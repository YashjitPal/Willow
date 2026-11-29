import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { MaterialSymbol } from '@willow/ui/MaterialSymbol';
import { SourceCard, type SourceChipItem } from '@willow/ui/SourceChip';
import { useInjectStyles } from '@willow/ui/streaming-markdown-styles';
import { useThemeMode } from '@willow/core/theme-mode';
import { useCompactViewport } from './use-compact-viewport';

type Reaction = 'like' | 'dislike' | null;

const noop = () => {};

interface ResponseActionsProps {
  taskActions?: { exportToDocs: () => void; draftInGmail: () => void };
  reaction: Reaction;
  listening: boolean;
  canRedo: boolean;
  canShowThinking: boolean;
  /** Whether the turn was grounded. Gemini only offers "View sources" on a
   *  response that actually used search. */
  canShowSources: boolean;
  /**
   * Turn the user stopped. Gemini drops most of the row for these: rating a
   * reply it never finished writing is meaningless, and there is no complete
   * answer to copy. Measured on two stopped turns in the live app — one with
   * body text, one stopped before any arrived:
   *
   *   stopped + last turn  -> refresh ("Redo"), flag ("Report legal issue")
   *   stopped, not last    -> flag only
   *
   * Redo tracks `canRedo` exactly as it does on a normal turn (only the last
   * assistant turn had it), so the two rules compose rather than conflict.
   */
  isStopped?: boolean;
  /** Gemini's <=960px row: bigger buttons and glyphs, spaced apart. */
  compact?: boolean;
  onLike: () => void;
  onDislike: () => void;
  onRedo: () => void;
  onCopy: () => void;
  /**
   * A generated-media turn. Gemini's row offers no Copy there: an image or video turn has
   * Share in its place, a music turn neither. Below 960px the Share goes too (the card's own
   * share button stays), leaving the ratings, regenerate and more.
   */
  media?: { kind: 'image' | 'video' | 'music'; onShare: () => void };
  onListen: () => void;
  onShowThinking: () => void;
  onShowSources: () => void;
}

interface MenuPosition {
  left: number;
  top?: number;
  bottom?: number;
}

const ACTION_BUTTON =
  'flex shrink-0 items-center justify-center rounded-full text-[#e6e6e6] transition-colors duration-150 hover:bg-white/[0.08] hover:text-[#e6e6e6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25';
const LIGHT_ACTION_BUTTON =
  'flex shrink-0 items-center justify-center rounded-full text-[#000000] transition-colors duration-150 hover:bg-black/[0.08] hover:text-[#000000] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black/25';
const ACTION_BUTTON_SIZE = 'h-8 w-8 p-1';

const RESPONSE_SYMBOL_PROPS = {
  family: 'luminous' as const,
  size: 20,
  weight: 320,
  roundness: 100,
  opticalSize: 20,
};

/*
 * Gemini's row at <=960px, measured at 390 and 800: 36px buttons around 24px
 * `lm-icon-l` glyphs (weight 300), 12px apart in a 48px row. On a phone the row
 * starts at the text's edge, so the glyphs sit 6px in from it; from 769px it
 * starts 6px out, so they line up with the text the way desktop's do.
 */
const COMPACT_ACTION_BUTTON_SIZE = 'h-9 w-9 p-1.5';
const COMPACT_ACTION_BUTTON =
  'flex shrink-0 items-center justify-center rounded-full text-[#e0e0e0] transition-colors duration-150 hover:bg-white/[0.08] hover:text-[#e0e0e0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25';
const COMPACT_RESPONSE_SYMBOL_PROPS = {
  family: 'luminous' as const,
  size: 24,
  weight: 300,
  roundness: 100,
  opticalSize: 24,
};
const COMPACT_ACTION_ROW = 'flex h-12 items-center gap-3 -ml-1.5 max-[768px]:ml-0';

/**
 * The "Show code" / "Hide code" pill for a turn that ran code.
 *
 * Sits in the response header, right-aligned, above the body — Gemini puts it in
 * `response-container-header`, not inside the panel, so it is one control per
 * response rather than one per block.
 *
 * Measured: 32px tall, 0/16px padding, fully round, 5px between label and icon.
 * The label is grey and the 16px icon beside it is blue — the button's own colour
 * is the blue, and the label overrides itself back to grey.
 *
 * The icon is inline SVG rather than a symbol font on purpose: the bundled
 * "Google Symbols" and "Luminous Symbols" faces are *subsetted* kits, and neither
 * contains `code` / `code_off`, so a MaterialSymbol here rendered fallback blobs
 * instead of a glyph. Drawing it also makes the optical centring exact, which the
 * font route did not.
 */
const CodeGlyph: React.FC<{ struck: boolean }> = ({ struck }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M6.1 4.3 L2.5 8 L6.1 11.7" />
    <path d="M9.9 4.3 L13.5 8 L9.9 11.7" />
    {struck && <path d="M13.2 2.8 L2.8 13.2" />}
  </svg>
);

export const ShowCodeToggle: React.FC<{ open: boolean; onToggle: () => void }> = ({
  open,
  onToggle,
}) => {
  const { isLight } = useThemeMode();
  return (
    <div className="flex h-8 items-center justify-end">
      <button
        type="button"
        onClick={onToggle}
        // Same reason as the action row: this button sits inside the response's
        // hover group, so letting a click focus it kept a non-latest turn's action
        // buttons visible after the pointer left. Keyboard focus is unaffected.
        onMouseDown={(event) => event.preventDefault()}
        aria-expanded={open}
        data-test-id="toggle-code-button"
        className={`flex h-8 items-center justify-center gap-[5px] rounded-full px-4 ${
          isLight
            ? 'text-[color:var(--sync-0b57d0,#0b57d0)] hover:bg-black/[0.08] focus-visible:ring-black/25'
            : 'text-[color:var(--sync-a8c7fa,#a8c7fa)] hover:bg-white/[0.08] focus-visible:ring-white/25'
        } transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2`}
      >
        <span
          className={`text-[15px] font-[370] leading-5 ${isLight ? 'text-[#1f1f1f]' : 'text-[#e3e3e3]'}`}
          style={{ fontVariationSettings: '"ROND" 0, "slnt" 0, "wdth" 92, "wght" 370' }}
        >
          {open ? 'Hide code' : 'Show code'}
        </span>
        <span className={`flex h-4 w-4 shrink-0 items-center justify-center ${isLight ? 'text-[color:var(--sync-0b57d0,#0b57d0)]' : 'text-[color:var(--sync-a8c7fa,#a8c7fa)]'}`}>
          <CodeGlyph struck={open} />
        </span>
      </button>
    </div>
  );
};

export const ResponseActions: React.FC<ResponseActionsProps> = ({
  taskActions,
  reaction,
  listening,
  canRedo,
  canShowThinking,
  canShowSources,
  isStopped = false,
  compact = false,
  onLike,
  onDislike,
  onRedo,
  onCopy,
  media,
  onListen,
  onShowThinking,
  onShowSources,
}) => {
  const { isLight } = useThemeMode();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState<MenuPosition>({ left: 0, bottom: 0 });

  const actionButtonClass = `${compact ? COMPACT_ACTION_BUTTON_SIZE : ACTION_BUTTON_SIZE} ${
    isLight ? LIGHT_ACTION_BUTTON : compact ? COMPACT_ACTION_BUTTON : ACTION_BUTTON
  }`;
  const symbolProps = compact ? COMPACT_RESPONSE_SYMBOL_PROPS : RESPONSE_SYMBOL_PROPS;

  /*
   * Row order is Gemini's, measured from the open menu: "View sources" sits
   * between "Report legal issue" and "Show thinking steps", not at the end.
   * Both trailing rows are conditional and compose in that order.
   */
  const menuItems = [
    ...(taskActions ? [] : [{ label: 'Branch in new chat', symbol: 'arrow_split' }]),
    { label: listening ? 'Stop listening' : 'Listen', symbol: listening ? 'stop_circle' : 'tts', action: onListen },
    { label: 'Export to Docs', symbol: 'docs', action: taskActions?.exportToDocs },
    { label: 'Draft in Gmail', symbol: 'gmail', action: taskActions?.draftInGmail },
    { label: 'Report legal issue', symbol: 'flag' },
    ...(canShowSources ? [{ label: 'View sources', symbol: 'link_2', action: onShowSources }] : []),
    ...(canShowThinking ? [{ label: 'Show thinking steps', symbol: 'route', action: onShowThinking }] : []),
  ];

  const menuWidth = taskActions ? (compact ? 227 : 195) : 208;
  const largeMenuRows = taskActions && compact;
  const menuRowHeight = largeMenuRows ? 40 : 36;
  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;

    // Derived rather than tabulated: each row is h-9 (36px, Gemini's measured
    // row height) inside the pane's p-2. The two constants this replaces (196
    // and 232) are what the formula returns for 5 and 6 rows, and a third
    // conditional row made the table the wrong shape.
    const menuHeight = menuItems.length * menuRowHeight + 16;
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - menuWidth - 8);
    const opensAbove = rect.top > menuHeight + 16;

    setMenuPosition(
      opensAbove
        ? { left, bottom: window.innerHeight - rect.top + 4 }
        : { left, top: rect.bottom + 4 },
    );
    setMenuOpen(true);
  };

  useEffect(() => {
    if (!menuOpen) return;

    const close = () => setMenuOpen(false);
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [menuOpen]);

  const runMenuAction = (action?: () => void) => {
    setMenuOpen(false);
    action?.();
  };

  const rowStyle = compact
    ? undefined
    : ({
        '--response-action-size': '2rem',
        '--response-icon-size': `${RESPONSE_SYMBOL_PROPS.size}px`,
        marginInlineStart: 'calc((var(--response-icon-size) - var(--response-action-size)) / 2)',
      } as React.CSSProperties);
  const rowClass = compact ? COMPACT_ACTION_ROW : 'flex h-8 items-center';

  // A stopped turn gets its own short row. Returning early also keeps the
  // more_horiz menu portal unmounted, which is right: the menu is reached
  // through a button this row does not render.
  if (isStopped) {
    return (
      <div className={rowClass} aria-label="Response actions" style={rowStyle}>
        {canRedo && (
          <button type="button" className={actionButtonClass} onClick={onRedo} aria-label="Redo" title="Redo">
            <MaterialSymbol {...symbolProps} name="refresh" />
          </button>
        )}
        <button
          type="button"
          className={actionButtonClass}
          aria-label="Report legal issue"
          /*
           * The button's own label, as Gemini's action row shows it — not
           * "Unavailable in Willow", which is what this used to say. That
           * string was written when the native bubble's several-hundred-ms
           * dwell delay kept it effectively unseen; <GlobalTooltips> shows
           * every `title` instantly, so it became a visible non-Gemini string
           * on an otherwise-matching row. `disabled` + `aria-disabled` carry
           * the unavailability, the same split the three-dot menu rows use.
           */
          title="Report legal issue"
          disabled
          aria-disabled
        >
          <MaterialSymbol {...symbolProps} name="flag" />
        </button>
      </div>
    );
  }

  return (
    <>
      <div
        className={rowClass}
        aria-label="Response actions"
        style={rowStyle}
      >
        <button
          type="button"
          className={`${actionButtonClass} ${reaction === 'like' ? (isLight ? 'bg-black/[0.08] text-[#000000]' : 'bg-white/[0.09] text-[#e3e3e3]') : ''}`}
          onClick={onLike}
          aria-label="Good response"
          title="Good response"
        >
          <MaterialSymbol {...symbolProps} name="thumb_up" fill={reaction === 'like'} />
        </button>
        <button
          type="button"
          className={`${actionButtonClass} ${reaction === 'dislike' ? (isLight ? 'bg-black/[0.08] text-[#000000]' : 'bg-white/[0.09] text-[#e3e3e3]') : ''}`}
          onClick={onDislike}
          aria-label="Bad response"
          title="Bad response"
        >
          <MaterialSymbol {...symbolProps} name="thumb_down" fill={reaction === 'dislike'} />
        </button>
        {canRedo && (
          <button type="button" className={actionButtonClass} onClick={onRedo} aria-label="Redo" title="Redo">
            <MaterialSymbol {...symbolProps} name="refresh" />
          </button>
        )}
        {media ? (
          media.kind !== 'music' && (
            <button
              type="button"
              className={`${actionButtonClass} max-[960px]:hidden`}
              onClick={media.onShare}
              aria-label={`Share ${media.kind}`}
              title={`Share ${media.kind}`}
            >
              <MaterialSymbol {...symbolProps} name="share_1" />
            </button>
          )
        ) : (
          <button type="button" className={actionButtonClass} onClick={onCopy} aria-label="Copy" title="Copy">
            {/* No tick. Measured before and after a copy in the live app, the
                glyph never changes — the snackbar is the whole feedback. */}
            <MaterialSymbol {...symbolProps} name="copy" />
          </button>
        )}
        <button
          ref={triggerRef}
          type="button"
          className={`${actionButtonClass} ${menuOpen ? (isLight ? 'bg-black/[0.08] text-[#000000]' : 'bg-white/[0.09] text-[#e3e3e3]') : ''}`}
          onClick={() => (menuOpen ? setMenuOpen(false) : openMenu())}
          aria-label="Show more options"
          aria-expanded={menuOpen}
          title="More"
        >
          <MaterialSymbol {...symbolProps} name="more_horiz" />
        </button>
      </div>

      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {menuOpen && (
            <motion.div
              ref={menuRef}
              role="menu"
              initial={{ opacity: 0, scale: 0.96, y: 5 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 3 }}
              transition={{ duration: 0.14, ease: [0.2, 0, 0, 1] }}
              className={`fixed z-[200] w-[208px] rounded-[20px] ${
                isLight
                  ? 'bg-white shadow-[0_0_20px_rgba(0,0,0,0.04)] border border-black/10 text-[#1f1f1f]'
                  : 'bg-[#1f1f1f] text-[#e6e6e6]'
              } p-2 font-['Google_Sans_Flex','Google_Sans','Helvetica_Neue',sans-serif]`}
              style={{
                ...menuPosition,
                width: menuWidth,
                transformOrigin: menuPosition.bottom !== undefined ? 'left bottom' : 'left top',
              }}
            >
              {menuItems.map(({ label, symbol, action }) => {
                const unavailable = !action;
                return (
                  <button
                    key={label}
                    type="button"
                    role="menuitem"
                    disabled={unavailable}
                    style={largeMenuRows ? { height: menuRowHeight, fontSize: 15, lineHeight: '20px' } : undefined}
                    aria-disabled={unavailable}
                    /*
                     * No `title` here. A menu row already states what it does,
                     * and hovering one must not raise a tooltip over the menu —
                     * this used to carry title="Unavailable in Willow", which
                     * was invisible behind the native bubble's dwell delay and
                     * became an instant tooltip once <GlobalTooltips> took over
                     * every `title` in the app. `disabled` + `aria-disabled`
                     * already carry the unavailability, visually and to AT.
                     */
                    className={`flex h-9 w-full items-center gap-2 rounded-xl px-2 text-left text-[13px] font-normal leading-[17px] ${
                      isLight
                        ? 'text-[#1f1f1f] hover:bg-black/[0.06] focus-visible:bg-black/[0.06]'
                        : 'text-[#e6e6e6] hover:bg-white/[0.08] focus-visible:bg-white/[0.08]'
                    } transition-colors focus-visible:outline-none disabled:cursor-not-allowed disabled:hover:bg-transparent`}
                    onClick={() => runMenuAction(action)}
                  >
                    <span className={`flex h-5 w-5 shrink-0 items-center justify-center ${isLight ? 'text-[#000000]' : 'text-[#e3e3e3]'}`}>
                      {symbol === 'route' ? (
                        <MaterialSymbol
                          family="google-symbols"
                          name="route"
                          size={20}
                          weight={320}
                          variationSettings='"FILL" 0, "GRAD" 0, "ROND" 100, "opsz" 20, "wght" 320'
                        />
                      ) : (
                        <MaterialSymbol {...RESPONSE_SYMBOL_PROPS} name={symbol} />
                      )}
                    </span>
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
};

interface ThoughtBlock {
  title?: string;
  body: string;
}

const parseThoughtBlocks = (text: string): ThoughtBlock[] => {
  const chunks = text
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n+/)
    .map((block) => block.trim())
    .filter(Boolean);

  const blocks: ThoughtBlock[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    const block = chunks[index];
    const standaloneHeading = block.match(/^(?:#{1,6}\s+(.+?)|\*\*(.+?)\*\*):?$/);
    const nextChunk = chunks[index + 1];

    if (standaloneHeading && nextChunk && !/^(?:#{1,6}\s+|\*\*.+?\*\*:?$)/.test(nextChunk)) {
      blocks.push({ title: (standaloneHeading[1] || standaloneHeading[2]).trim(), body: nextChunk });
      index += 1;
      continue;
    }

    const heading = block.match(/^(?:#{1,6}\s+|\*\*)([^\n*]+?)(?:\*\*)?(?:\n+|:\s+)([\s\S]+)$/);
    if (heading) {
      blocks.push({ title: heading[1].trim(), body: heading[2].trim() });
      continue;
    }

    const lines = block.split('\n');
    if (lines.length > 1 && lines[0].length <= 72) {
      blocks.push({
        title: lines[0].replace(/^[-*#\s]+|[*:]+$/g, '').trim(),
        body: lines.slice(1).join('\n').trim(),
      });
      continue;
    }

    blocks.push({ body: block });
  }

  return blocks;
};

/**
 * The right-hand context panel, shared by "Show thinking steps" and "View
 * sources".
 *
 * Shared because Gemini shares it: both are the same `context-sidebar` element
 * with a different child (`side-bar-thoughts` / `side-bar-sources`), so the
 * measurements below describe one surface, not two that happen to match —
 * 400x793.6 at (1120, 16), 16px radius, 0.8px rgba(255,255,255,0.12) border,
 * a 64px header padded `12px 12px 12px 24px`, a 20/24 470-weight title and a
 * 40px `close` button in #c4c7c5 with aria-label "Close sidebar".
 *
 * Below 961px the same element becomes a sheet over the whole screen, top bar
 * included, measured at 800x1280: `position: fixed` at (0, 0), #131314, no border,
 * radius or scrim, with the header and contents unchanged. It enters on
 * `margin-inline-end` -424px -> 0 (300ms, `cubic-bezier(0.2, 0, 0, 1)`) with opacity
 * 0 -> 1 (200ms, linear), so its left edge never moves and only the right-aligned
 * close button slides; leaving reverses it. Focus moves to the close button as it opens, which Gemini marks with its
 * program-focus ring (0.8px #a8c7fa) over a 12% state layer until focus leaves.
 * It is portalled to `body` because the shell's top-bar controls stack above
 * anything inside the chat column.
 */
const ContextSidebar: React.FC<{
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ title, onClose, children }) => {
  const { isLight } = useThemeMode();
  const isCompact = useCompactViewport();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [programFocused, setProgramFocused] = useState(false);
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!isCompact) return;
    closeRef.current?.focus({ preventScroll: true });
    setProgramFocused(true);
  }, [isCompact]);

  if (isCompact) {
    return createPortal(
      <motion.aside
        aria-label={title}
        initial={{ opacity: 0, marginRight: -424 }}
        animate={{ opacity: 1, marginRight: 0 }}
        exit={{ opacity: 0, marginRight: -424 }}
        // Keeps framer-motion off WAAPI for opacity: its hand-off when that animation
        // ends paints one frame at the starting value, a full-screen flash here.
        onUpdate={noop}
        transition={{
          marginRight: { duration: 0.3, ease: [0.2, 0, 0, 1] },
          opacity: { duration: 0.2, ease: 'linear' },
        }}
        className={`fixed inset-0 z-[1000] flex flex-col overflow-hidden ${
          isLight ? 'bg-white text-[#1f1f1f]' : 'bg-[#131314] text-[#e3e3e3]'
        } font-['Google_Sans_Flex','Google_Sans','Helvetica_Neue',sans-serif]`}
      >
        <header className="flex h-16 shrink-0 items-center justify-between py-3 pl-6 pr-3">
          <h2
            className={`text-[20px] font-[470] leading-6 ${isLight ? 'text-[#1f1f1f]' : ''}`}
            style={{ fontVariationSettings: '"ROND" 20, "slnt" 0, "wdth" 94, "wght" 470' }}
          >
            {title}
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            onBlur={() => setProgramFocused(false)}
            className={`flex h-10 w-10 items-center justify-center rounded-full outline-none ${
              isLight ? 'text-[#444746]' : 'text-[#c4c7c5]'
            }`}
            style={programFocused ? {
              backgroundColor: isLight ? 'rgba(68, 71, 70, 0.12)' : 'rgba(196, 199, 197, 0.12)',
              boxShadow: `inset 0 0 0 0.8px ${isLight ? 'var(--sync-0b57d0, #0b57d0)' : 'var(--sync-a8c7fa, #a8c7fa)'}`,
            } : undefined}
            aria-label="Close sidebar"
            title="Close"
          >
            <MaterialSymbol
              family="google-symbols"
              name="close"
              size={24}
              weight={400}
              roundness={0}
              symbolWidth={92}
            />
          </button>
        </header>
        {children}
      </motion.aside>,
      document.body,
    );
  }

  return (
    <>
      <motion.button
        type="button"
        aria-label={`Close ${title.toLowerCase()}`}
        className="absolute inset-0 z-40 bg-black/55 min-[1024px]:hidden"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        onClick={onClose}
      />
      <motion.aside
        aria-label={title}
        initial={{ opacity: 0, x: 424 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: 424 }}
        transition={{
          x: { duration: 0.3, ease: [0.2, 0, 0, 1] },
          opacity: { duration: 0.2, ease: [0.2, 0, 0, 1] },
        }}
        className={`absolute bottom-2 sm:bottom-4 right-2 sm:right-3 top-2 sm:top-4 z-50 flex w-[400px] max-w-[calc(100%_-_32px)] flex-col overflow-hidden rounded-xl sm:rounded-2xl border ${
          isLight
            ? 'border-black/10 bg-white text-[#1f1f1f] shadow-2xl'
            : 'border-white/[0.12] bg-[var(--studio-surface)] text-[#e3e3e3]'
        } font-['Google_Sans_Flex','Google_Sans','Helvetica_Neue',sans-serif]`}
      >
        <header className="flex h-16 shrink-0 items-center justify-between py-3 pl-6 pr-3">
          <h2
            className={`text-[20px] font-[470] leading-6 ${isLight ? 'text-[#1f1f1f]' : ''}`}
            style={{ fontVariationSettings: '"ROND" 20, "slnt" 0, "wdth" 94, "wght" 470' }}
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className={`flex h-10 w-10 items-center justify-center rounded-full ${
              isLight
                ? 'text-[#444746] hover:bg-black/[0.06] hover:text-[#1f1f1f] focus-visible:ring-black/25'
                : 'text-[#c4c7c5] hover:bg-white/[0.08] hover:text-[#e3e3e3] focus-visible:ring-white/25'
            } transition-colors focus-visible:outline-none focus-visible:ring-2`}
            aria-label="Close sidebar"
            title="Close"
          >
            <MaterialSymbol
              family="google-symbols"
              name="close"
              size={24}
              weight={400}
              roundness={0}
              symbolWidth={92}
            />
          </button>
        </header>
        {children}
      </motion.aside>
    </>
  );
};

/**
 * "View sources". Gemini's `side-bar-sources` is padded `0 12px` and holds
 * `.all-sources` — a 12px-gap flex column with `0 0 12px` padding — of
 * `inline-source-card`, the same component its inline hover pane uses. Willow
 * renders that same component too (`SourceCard`), so the card itself needs no
 * rules here.
 *
 * Gemini's card carries a third row -- a 2-line clamped snippet -- which is why
 * its card measures 98.4px against our 56.4px. `SourceCard` renders that row
 * whenever `GroundingSource.snippet` is set, so this panel gains it for free on
 * the providers that send one (Anthropic's `cited_text`) and keeps the shorter
 * card on the ones that do not (Gemini, OpenAI, xAI). Nothing to decide here:
 * the card owns that choice for both call sites.
 */
export const SourcesSidebar: React.FC<{
  sources: SourceChipItem[];
  onClose: () => void;
}> = ({ sources, onClose }) => {
  // SourceCard's rules live in the streaming-markdown stylesheet, which is
  // injected by StreamingMarkdown. That is already mounted behind this panel,
  // but the call is idempotent and makes the dependency explicit rather than
  // relying on a sibling having rendered first.
  useInjectStyles();

  return (
    <ContextSidebar title="Sources" onClose={onClose}>
      <div className="gemini-chat-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-3">
        {sources.map((source, index) => (
          <SourceCard key={`${source.uri}-${index}`} source={source} />
        ))}
      </div>
    </ContextSidebar>
  );
};

interface ThinkingStepsSidebarProps {
  thinkingText: string;
  modelLabel: string;
  isError?: boolean;
  onClose: () => void;
}

export const ThinkingStepsSidebar: React.FC<ThinkingStepsSidebarProps> = ({
  thinkingText,
  modelLabel,
  isError = false,
  onClose,
}) => {
  const { isLight } = useThemeMode();
  const isCompact = useCompactViewport();
  const blocks = parseThoughtBlocks(thinkingText);
  const isProModel = /\bpro\b/i.test(modelLabel);
  // Below 961px Gemini's thought titles and the dotted rail take the narrow on-surface.
  const thoughtInk = isCompact ? '#e0e0e0' : '#e6e6e6';

  return (
    <ContextSidebar title="Thinking steps" onClose={onClose}>
      <div className="gemini-chat-scrollbar my-2 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-4">
          <div
            className="ml-[7px] flex flex-col gap-2 pl-[25px]"
            style={{
              backgroundImage: isLight
                ? 'radial-gradient(circle closest-side, #747775 100%, transparent 100%)'
                : `radial-gradient(circle closest-side, ${thoughtInk} 100%, transparent 100%)`,
              backgroundPosition: '0 0',
              backgroundRepeat: 'repeat-y',
              backgroundSize: '1px 4px',
            }}
          >
            {blocks.map((block, index) => (
              <section
                key={`${block.title || 'thought'}-${index}`}
                className="flex flex-col gap-4 px-2 pb-2"
              >
                {block.title && (
                  <h3
                    className={`text-[15px] font-normal leading-5 ${isLight ? 'text-[#1f1f1f]' : ''}`}
                    style={{
                      fontVariationSettings: '"ROND" 0, "slnt" 0, "wdth" 92, "wght" 540',
                      ...(isLight ? {} : { color: thoughtInk }),
                    }}
                  >
                    {block.title}
                  </h3>
                )}
                <p
                  className={`whitespace-pre-wrap text-[15px] font-normal leading-5 ${isLight ? 'text-[rgba(0,0,0,0.55)]' : 'text-white/55'}`}
                  style={{
                    fontVariationSettings: '"ROND" 0, "slnt" 0, "wdth" 92, "wght" 400',
                    overflowWrap: 'anywhere',
                  }}
                >
                  {block.body}
                </p>
              </section>
            ))}
          </div>

          <div
            className={`flex flex-col gap-4 text-[15px] leading-5 ${isLight ? 'text-[#1f1f1f]' : ''}`}
            style={{ fontVariationSettings: '"ROND" 0, "slnt" 0, "wdth" 92, "wght" 400' }}
          >
            <div className="flex items-center gap-5">
              <span className={`flex h-5 w-5 items-center justify-center ${isLight ? 'text-[#1f1f1f]' : 'text-[#e3e3e3]'}`}>
                <MaterialSymbol
                  family="google-symbols"
                  name={isError ? 'close' : 'check'}
                  size={20}
                  weight={400}
                  roundness={0}
                  symbolWidth={92}
                  opticalSize={20}
                />
              </span>
              <span>{isError ? 'Error' : 'Done'}</span>
            </div>
            <div className="flex items-center gap-5">
              <span className={`flex h-5 w-5 items-center justify-center ${isLight ? 'text-[#1f1f1f]' : 'text-[#e3e3e3]'}`}>
                {isProModel ? (
                  <MaterialSymbol
                    name="auto_awesome"
                    size={20}
                    weight={300}
                    opticalSize={20}
                  />
                ) : (
                  <MaterialSymbol
                    family="luminous"
                    name="spark_outline"
                    size={24}
                    weight={300}
                    roundness={100}
                    opticalSize={24}
                    style={{ width: 20 }}
                  />
                )}
              </span>
              <span>Used {modelLabel}</span>
            </div>
          </div>
      </div>
    </ContextSidebar>
  );
};
