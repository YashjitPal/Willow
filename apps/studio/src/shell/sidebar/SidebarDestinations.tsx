import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { MaterialSymbol } from '@willow/ui/MaterialSymbol';
import { useCompactViewport } from '@willow/chat/use-compact-viewport';
import { SidebarItem } from './SidebarPrimitives';

type Destination = React.ReactElement<React.ComponentProps<typeof SidebarItem>>;

function visibleDestinations(children: React.ReactNode): Destination[] {
  return React.Children.toArray(children).flatMap(child => {
    if (React.isValidElement<{ children: React.ReactNode }>(child) && child.type === React.Fragment) {
      return visibleDestinations(child.props.children);
    }
    return React.isValidElement<Destination['props']>(child) && child.type === SidebarItem ? [child] : [];
  });
}

export function SidebarDestinations({ children, isCollapsed }: { children: React.ReactNode; isCollapsed: boolean }) {
  const destinations = visibleDestinations(children);
  // New chat is the first destination and lives above the sidebar scroller.
  if (isCollapsed || destinations.length <= 4) return <>{children}</>;
  return <>
    {destinations.slice(0, 4).map(row => React.cloneElement(row, { key: row.props.label }))}
    <MoreDestinations rows={destinations.slice(4)} />
  </>;
}

function MoreDestinations({ rows }: { rows: Destination[] }) {
  const id = useId();
  const compact = useCompactViewport();
  const iconSize = compact ? 24 : 20;
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const cancelClose = () => clearTimeout(timer.current);
  const show = () => { cancelClose(); setOpen(true); };
  const close = () => { cancelClose(); setOpen(false); };
  const deferClose = () => { cancelClose(); timer.current = setTimeout(() => setOpen(false), 150); };
  useEffect(() => () => clearTimeout(timer.current), []);

  useLayoutEffect(() => {
    const panel = menu.current;
    const button = trigger.current;
    if (!open || !panel || !button) return;
    panel.showPopover();
    const place = () => {
      const anchor = button.getBoundingClientRect();
      panel.style.left = Math.max(0, Math.min(anchor.right, window.innerWidth - panel.offsetWidth) - 4) + 'px';
      panel.style.top = Math.max(0, Math.min(anchor.top, window.innerHeight - panel.offsetHeight)) + 'px';
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(panel);
    resize.observe(button);
    const outside = (event: PointerEvent) => {
      if (!panel.contains(event.target as Node) && !button.contains(event.target as Node)) close();
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      panel.hidePopover();
      resize.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      trigger.current?.focus();
      close();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    show();
    const key = event.key;
    requestAnimationFrame(() => {
      const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
      if (!items.length) return;
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1 :
        key === 'ArrowDown' ? (index + 1) % items.length : (Math.max(0, index) - 1 + items.length) % items.length;
      items[next].focus();
    });
  };

  return (
    <div className="sidebar-more" onKeyDown={onKeyDown} onFocus={show}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) deferClose(); }}
      onPointerEnter={event => { if (event.pointerType === 'mouse') show(); }}
      onPointerLeave={event => { if (event.pointerType === 'mouse') deferClose(); }}>
      <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={id}
        className="sidebar-more-trigger sidebar-item-row" onClick={show}>
        <span className="sidebar-item-icon-box"><MaterialSymbol family="luminous" name="more_horiz" size={20} opticalSize={20} /></span>
        <span className="sidebar-item-label">More</span>
      </button>
      <div ref={menu} id={id} popover="manual" role="menu" aria-label="More" className="sidebar-more-menu"
        onPointerEnter={event => { if (event.pointerType === 'mouse') cancelClose(); }}
        onPointerLeave={event => { if (event.pointerType === 'mouse') deferClose(); }}>
        {rows.map(({ props: { icon: Icon, symbol, label, active, onClick } }) => (
          <button key={label} type="button" role="menuitem" aria-current={active ? 'page' : undefined}
            onClick={() => { close(); onClick?.(); }}>
            {symbol ? <MaterialSymbol family="luminous" name={symbol} size={iconSize} opticalSize={iconSize} weight={compact ? 300 : 320} />
              : Icon && <Icon size={iconSize} strokeWidth={1.85} />}
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
