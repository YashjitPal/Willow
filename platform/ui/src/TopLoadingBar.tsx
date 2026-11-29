import React from 'react';
import { getWorkspaceTheme } from '@willow/core/workspace-theme';
import { MaterialLinearProgress } from './MaterialLinearProgress';
import './TopLoadingBar.css';

interface TopLoadingBarProps {
  active: boolean;
  leftOffset?: number;
  workspaceColor?: string;
}

export const TopLoadingBar: React.FC<TopLoadingBarProps> = ({ active, leftOffset = 0, workspaceColor }) => {
  if (!active) return null;

  return (
    <MaterialLinearProgress
      label="Loading page"
      className="willow-top-loading-bar"
      style={{
        left: `calc(var(--willow-frame-left, 0px) + max(${leftOffset}px, var(--willow-frame-radius, 0px)))`,
        color: `var(--willow-light-loadbar, ${getWorkspaceTheme(workspaceColor).loadbar.hex})`,
      }}
    />
  );
};

export default TopLoadingBar;
