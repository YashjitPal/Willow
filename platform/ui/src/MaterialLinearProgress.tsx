import React from 'react';
import './MaterialLinearProgress.css';

interface MaterialLinearProgressProps {
  label: string;
  className: string;
  style?: React.CSSProperties;
}

export function MaterialLinearProgress({ label, className, style }: MaterialLinearProgressProps) {
  return (
    <div className={`willow-linear-progress ${className}`} style={style} role="progressbar" aria-label={label}>
      <div className="willow-linear-progress-bar willow-linear-progress-bar--primary">
        <span className="willow-linear-progress-inner" />
      </div>
      <div className="willow-linear-progress-bar willow-linear-progress-bar--secondary">
        <span className="willow-linear-progress-inner" />
      </div>
    </div>
  );
}
