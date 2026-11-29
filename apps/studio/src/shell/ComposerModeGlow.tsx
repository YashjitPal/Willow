import React, { useState } from 'react';
import { useCompactViewport } from '@willow/chat/use-compact-viewport';
import { useThemeMode } from '@willow/core/theme-mode';
import { taskGlowColors } from '@willow/media/home-glow';

export function ComposerModeGlow({ workspaceColor, mode, fromChat }: {
  workspaceColor?: string | null;
  mode: 'chat' | 'task';
  fromChat: boolean;
}) {
  const { isLight } = useThemeMode();
  const compact = useCompactViewport();
  const [growOnEntry] = useState(!fromChat);
  return <div aria-hidden="true" className="willow-composer-mode-glow willow-gemini-home-glow"
    data-mode={mode} data-grow={growOnEntry}
    style={taskGlowColors(workspaceColor, isLight, compact) as React.CSSProperties}>
    <div className="willow-home-glow-layer" />
  </div>;
}
