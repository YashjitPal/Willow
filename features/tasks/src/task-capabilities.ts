import { boundMcpTools, connectEnabledMcpServers } from '@willow/ai/mcp/mcp-store';
import { enabledSkills } from '@willow/core/skill-library';
import {
  connectorForAction,
  connectorForRead,
  geminiActionTools,
  geminiReadTools,
  runPersonalTool,
  usableConnectors,
  type ConnectorId,
} from '@willow/personal';
import type { TasksConnectorTool } from './harness/tasks-tools';

/** Each connector as an app on the timeline (its logo key and name), and whether it is Google Workspace. */
export const CONNECTOR_APPS: Record<ConnectorId, { app: string; label: string; workspace?: true }> = {
  gmail: { app: 'gmail', label: 'Gmail', workspace: true },
  calendar: { app: 'google-calendar', label: 'Google Calendar', workspace: true },
  drive: { app: 'google-drive', label: 'Google Drive', workspace: true },
  docs: { app: 'google-docs', label: 'Google Docs', workspace: true },
  tasks: { app: 'google-tasks', label: 'Google Tasks', workspace: true },
  youtube: { app: 'youtube', label: 'YouTube' },
  spotify: { app: 'spotify', label: 'Spotify' },
  github: { app: 'github', label: 'GitHub' },
};

interface Declaration {
  name: string;
  description: string;
  parameters?: { properties?: Record<string, { type?: string }>; required?: string[] };
}

/** A one-line argument signature the model can copy, from a declaration's parameters. */
export const argumentSignature = (parameters: Declaration['parameters'] | Record<string, unknown> | undefined): string => {
  const properties = (parameters as Declaration['parameters'])?.properties;
  if (!properties || Object.keys(properties).length === 0) return '{}';
  const required = new Set((parameters as Declaration['parameters'])?.required ?? []);
  const parts = Object.entries(properties).map(([name, definition]) => {
    const raw = (definition as { type?: unknown })?.type;
    const type = Array.isArray(raw) ? raw.join('|') : typeof raw === 'string' ? raw.toLowerCase() : 'any';
    return `${name}${required.has(name) ? '' : '?'}: ${type}`;
  });
  return `{ ${parts.join(', ')} }`;
};

/** The connected apps' tools for one run. */
const taskConnectorTools = (): TasksConnectorTool[] => {
  const connected = usableConnectors();
  if (connected.length === 0) return [];
  const declarations: Declaration[] = [
    ...(geminiReadTools(connected)?.functionDeclarations ?? []),
    ...(geminiActionTools(connected)?.functionDeclarations ?? []),
  ];
  return declarations.flatMap((declaration) => {
    const connector = connectorForRead(declaration.name) ?? connectorForAction(declaration.name);
    const app = connector ? CONNECTOR_APPS[connector] : undefined;
    if (!app) return [];
    return [{
      name: declaration.name,
      app: app.app,
      appLabel: app.label,
      description: declaration.description,
      signature: argumentSignature(declaration.parameters),
      run: async (args: Record<string, unknown>) => {
        const result = await runPersonalTool(declaration.name, args);
        if (!result) return { text: `${app.label} is not available right now. Tell the user, and do not guess at what it holds.`, failed: true };
        return { text: result.text };
      },
    }];
  });
};

export async function taskCapabilities(scope: string) {
  await connectEnabledMcpServers().catch(() => {});
  const servers = boundMcpTools().map((tool) => ({
    name: tool.qualifiedName,
    server: tool.serverLabel,
    description: tool.description,
    signature: argumentSignature(tool.inputSchema),
    call: async (args: Record<string, unknown>) => {
      const { text, failed } = await tool.client.callTool(tool.toolName, args);
      if (failed) throw new Error(text || `${tool.serverLabel} reported a failure.`);
      return text;
    },
  }));
  return { mcp: servers, connectors: taskConnectorTools(), connectedApps: [], skills: enabledSkills(scope) };
}
