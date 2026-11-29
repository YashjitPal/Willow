
import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '@nanostores/react';
import { useLocation, useNavigate } from 'react-router-dom';
import { deleteTask, listTasks, taskHistoryVersion, taskRun, updateTask } from '@willow/tasks/tasks-store';
import { 
  Home, 
  Search, 
  SquarePen,
  LayoutGrid, 
  PanelLeft,
  ArrowUpRight,
  LogIn,
  Terminal,
  Palette,
  Github,
  Heart,
} from 'lucide-react';
import { DiscordIcon } from './SidebarIcons';
import logo from '@willow/assets/brand/logo.png';
import './Sidebar.css';
import { useAuth } from '@willow/auth/AuthContext';
import { collectSavedModelsInCatalogOrder, getModelCategory } from '@willow/core/model-catalog';
import { getWorkspaceTheme } from '@willow/core/workspace-theme';
import { useThemeMode, setThemeChoice, type ThemeChoice as GeminiThemeChoice } from '@willow/core/theme-mode';
import { experimentsStore, type ExperimentId } from '@willow/core/experiments-store';
import { locationStore, requestUserLocation } from '@willow/core/location-store';
import { useLocalFS, isTempChatId } from '@willow/storage/local-fs/LocalFSContext';
import { chatDisplayName } from '@willow/storage/local-fs/chat-metadata';
import { useBackground, BackgroundType } from '../BackgroundContext';
import { checkCodeChat, forgetScannedCodeChat, hasScannedCodeChat, isCodeChat, isCodeChatBody, markCodeChat, markScannedCodeChat, migrateVerifiedLegacyCodeChat, readCodeChats, renameCodeChat, renameScannedCodeChat, unmarkCodeChat } from '@willow/storage/code-chat-storage';
import { requestCodeChatOpen } from '@willow/storage/code-chat-open-store';
import {
  STUDIO_SIDEBAR_COLLAPSED_WIDTH,
  STUDIO_SIDEBAR_EXPANDED_WIDTH,
} from '@willow/core/layout';
import {
  goToAllSparkTasks,
  goToSparkApps,
  goToSparkDot,
  goToSparkDots,
  goToSparkHome,
  goToSparkSchedules,
  goToSparkPages,
  goToSparkPets,
  goToSparkSkills,
  sparkLocation,
} from '@willow/spark/spark-store';
import { PetPawIcon } from '@willow/spark/pets/PetPawIcon';
import { setSparkActiveProject, sparkProjects, startSparkTaskInProject } from '@willow/spark/spark-projects';
import { addSparkFolderFromPicker } from '@willow/spark/SparkNativeBar';
import { SparkFolderSections } from './SparkFolderSections';
import { isDesktopApp } from '@willow/core/desktop-bridge';
import { isAndroidApp } from '@willow/core/android-bridge';
import { HARNESSES } from '@willow/harness/harnesses';
import { harnessRailGlyph } from '@willow/harness/HarnessLogos';
import { openHarnessTab } from '@willow/harness/harness-store';
import { SparkDotAvatar } from '@willow/spark/dots/DotsDirectory';
import { deleteSparkDot, sparkDotExpandRequest, sparkDotName, sparkDots, toggleSparkDotPin, type SparkDot } from '@willow/spark/dots/dots-store';
import { DotDeleteDialog, DotRenameDialog } from '@willow/spark/dots/DotDialogs';
import { openDotOnboarding, useCreationStore } from '@willow/spark/dots/state/creation-store';
import type { StudioExperience } from '@willow/core/types';
// NOTE: import from './index' (not './sidebar'). On a case-insensitive
// filesystem (Windows/macOS) './sidebar' can resolve to THIS file (Sidebar.tsx),
// causing a circular self-import whose named exports are undefined — which crashed
// the whole app to a black screen. '/index' forces the folder to resolve.
import { MediaIcon, SidebarItem, SidebarSkeleton, SectionHeader, UserMenu, RecentChatRow } from './index';
import { SettingsSheet, type SettingsSheetRow } from './SettingsSheet';
import { isCompactViewport, useCompactViewport } from '@willow/chat/use-compact-viewport';
import { $chatCreationPage, $chatCreationPageRequest, type ChatCreationPage } from '@willow/chat/chat-page-store';
import {
  $chatStatusFilter,
  chatStatusFilterLabel,
  chatStatusOf,
  chatStatusVersion,
  matchesChatStatusFilter,
  type ChatStatus,
} from '@willow/chat/chat-status';
import { chatTurnsVersion } from '@willow/chat/chat-turn-store';
import { ChatStatusFilterButton } from './ChatStatusFilter';
import { SidebarCloseButton, SidebarOpenButton, SidebarSearchButton } from './SidebarHeaderButtons';
import { SidebarDestinations } from './SidebarDestinations';
import { NotebooksSection } from '@willow/notebooks/NotebooksSection';
import { $chatDialogRequest, consumeChatDialogRequest } from '@willow/notebooks/chat-dialog-requests';
import { MoveChatDialog } from '@willow/notebooks/MoveChatDialog';
import { hydrateNotebooks, notebooksStore, subscribeToNotebookWrites } from '@willow/notebooks/notebooks-store';
import { AgentIcon } from '@willow/ui/AgentIcon';
import { MaterialSymbol } from '@willow/ui/MaterialSymbol';
import { ProfilePhoto } from '@willow/ui/ProfilePhoto';
import { GeminiDialog, GeminiDialogPill, GeminiOutlinedField } from '@willow/ui/GeminiDialog';
import {
  PINNED_CHATS_CHANGED_EVENT,
  emitChatActionIntent,
  onChatActionIntent,
  pinnedChatsStorageKey,
  readPinnedChats,
  writePinnedChats,
} from '../chat-actions';

// Recents renders a window over the chat list rather than the whole thing, and
// grows it as you scroll. The full id list is already in memory (localStorage),
// so this is purely a render budget — nothing is fetched on scroll.
const RECENTS_INITIAL_COUNT = 30;
const RECENTS_CHUNK_SIZE = 25;
// Grow before the user reaches the floor, so the next rows are usually already
// there. The scroller also holds Projects and the fixed nav items above Recents.
const RECENTS_GROW_THRESHOLD_PX = 240;
// How long the "loading more" spinner stays up. The rows are already in memory,
// so this is presentation, not work — it exists so the indicator is legible
// rather than a one-frame flash. Mirrors the top progress bar's 280ms floor.
const RECENTS_SPINNER_MIN_MS = 280;

// Stable identity for the "no pins yet" case, so the memos below don't churn
// during the effect-sized window after a scope switch.
const NO_PINNED_CHATS: string[] = [];

// Willow's Android app has no rail, so the agents the rail pins open from here, with its glyphs.
const ANDROID_AGENT_ROWS = HARNESSES.filter((harness) => harness.pinnedByDefault).map((harness) => {
  const Glyph = harnessRailGlyph(harness.id, 20);
  const Icon = ({ className }: { className?: string }) => <Glyph className={className} />;
  return { id: harness.id, label: harness.label, Icon };
});

// Returns a function whose identity never changes but which always invokes the
// latest render's implementation. Lets the memoized Recents rows receive stable
// handler props (so React.memo actually holds) without freezing any state they
// read. Same helper as MediaView's, for the same reason.
function useEventCallback<T extends (...args: any[]) => any>(fn: T): T {
  const ref = useRef(fn);
  useLayoutEffect(() => { ref.current = fn; });
  return useMemo(() => ((...args: any[]) => ref.current(...args)) as T, []);
}

// ── Inline menus (used once, kept here) ──────────────────────────────────────

/*
 * The Recents row menu's five items, styled from Gemini measurement:
 *
 *   BUTTON 36px tall, 163.26 wide, radius 12px, padding `0 8px`, background
 *   transparent -> rgba(230, 230, 230, 0.08) on hover (the hover tint is the
 *   item's OWN background, unlike the trigger and the pill, which use ripples).
 *   Icons are "Luminous Symbols" 20px at the menu's variation settings
 *   ("FILL" 0, "GRAD" 0, "ROND" 100, "opsz" 20, "wght" 320), rgb(230, 230, 230),
 *   inside a 24px box at dx 8. The label sits at dx 40 (8 pad + 24 icon + 8
 *   gap) in 13px/17px 400 at the row's width axis ("wdth" 92) — the same type
 *   as a Recents row, not the settings menu's.
 */
const GEMINI_MENU_ITEM_CLASS =
  'flex h-9 w-full min-w-0 items-center gap-2 rounded-xl px-2 text-left text-[13px] leading-[17px] font-normal tracking-normal text-[#e6e6e6] transition-colors hover:bg-[rgba(230,230,230,0.08)]';
const GEMINI_MENU_LABEL_CLASS =
  'truncate text-[13px] leading-[17px] font-normal tracking-normal text-[#e6e6e6]';

// ── Types ────────────────────────────────────────────────────────────────────

type GeminiSettingsMenuProps = {
  isOpen: boolean;
  isCollapsed: boolean;
  onClose: () => void;
  onSettingsClick?: (tabId?: string) => void;
  /** The button that opens it. A press there is the button's own, which closes the pane on
   *  its click; taken for a press outside, it closed the pane only for the click to reopen it. */
  triggerRef?: React.RefObject<HTMLElement | null>;
};

type GeminiSettingsItem = {
  id: string;
  label: string;
  icon: string;
  /*
   * `material-rounded` is the only family here that is NOT subsetted — it comes
   * from a full Google Fonts stylesheet — so it is the one that can name a glyph
   * the other two faces do not carry, without regenerating a subset URL.
   */
  iconFamily?: 'luminous' | 'google-symbols' | 'material-rounded' | 'spark-settings' | 'custom';
  trailingArrow?: boolean;
  /* Opens a hover flyout instead of doing anything on click. Gemini's Theme row only. */
  submenu?: 'theme';
  action?: 'settings';
  url?: string;
  /*
   * Hidden unless this Labs flag is on. A surface that ships opt-in has to hide
   * its settings row too, or the rail says the feature does not exist while this
   * pane offers to configure it.
   */
  requiresExperiment?: ExperimentId;
};

const GEMINI_SETTINGS_ITEMS: GeminiSettingsItem[] = [
  { id: 'activity', label: 'Activity', icon: 'history', iconFamily: 'luminous', action: 'settings' },
  { id: 'intelligence', label: 'Personal Intelligence', icon: 'personal_recommendations', iconFamily: 'luminous', action: 'settings' },
  { id: 'memory', label: 'Import memory to Willow', icon: 'upload_file', iconFamily: 'google-symbols', action: 'settings' },
  { id: 'labs', label: 'Labs', icon: 'experiment', iconFamily: 'material-rounded', action: 'settings' },
  { id: 'limits', label: 'Usage limits', icon: 'donut_large', iconFamily: 'google-symbols', action: 'settings' },
  { id: 'scheduled', label: 'Scheduled actions', icon: 'schedule', iconFamily: 'luminous', action: 'settings', requiresExperiment: 'old-skills-schedules' },
  { id: 'skills', label: 'Skills', icon: 'contract', iconFamily: 'luminous', action: 'settings' },
  { id: 'gems', label: 'Gems', icon: 'gems', iconFamily: 'luminous', action: 'settings' },
  { id: 'links', label: 'Your public links', icon: 'link', iconFamily: 'google-symbols', action: 'settings' },
  { id: 'theme', label: 'Theme', icon: 'routine', iconFamily: 'google-symbols', trailingArrow: true, submenu: 'theme' },
  { id: 'spark-settings', label: 'Willow Spark settings', icon: 'agent_mode_spark', iconFamily: 'spark-settings', action: 'settings' },
  { id: 'agents-settings', label: 'Agents Settings', icon: 'agent', iconFamily: 'custom', action: 'settings', requiresExperiment: 'agents-surface' },
  { id: 'models', label: 'Models', icon: 'spark', iconFamily: 'luminous', action: 'settings' },
  { id: 'notebook', label: 'Willow Notebook', icon: 'notebook_lm', iconFamily: 'luminous', action: 'settings' },
  { id: 'github', label: 'Github Repository', icon: 'github', iconFamily: 'custom', trailingArrow: true, url: 'https://github.com/YashjitPal/Willow-Code' },
  { id: 'discord', label: 'Discord', icon: 'discord', iconFamily: 'custom', trailingArrow: true },
];

const GeminiSparkSettingsIcon: React.FC = () => (
  <svg aria-hidden="true" className="h-6 w-6 shrink-0" viewBox="0 0 20 20" fill="none">
    <path d="M2.5 13.3337L4.16667 11.667" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    <path d="M6.66602 17.4997L8.33268 15.833" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    <path d="M2.5 17.5L7.5 12.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    <path d="M16.2365 7.71553C15.3377 7.32841 14.5515 6.79811 13.8767 6.12396C13.2025 5.44981 12.6716 4.66297 12.2851 3.76411C12.1366 3.41941 12.0173 3.06544 11.9258 2.70218C11.896 2.58352 11.79 2.5 11.6673 2.5C11.5447 2.5 11.4386 2.58352 11.4088 2.70218C11.3173 3.06544 11.198 3.41875 11.0495 3.76411C10.6624 4.66297 10.1321 5.44981 9.45794 6.12396C8.7838 6.79744 7.99696 7.32841 7.09809 7.71553C6.7534 7.86402 6.39942 7.98333 6.03616 8.07481C5.91751 8.10464 5.83398 8.2107 5.83398 8.33333C5.83398 8.45597 5.91751 8.56203 6.03616 8.59186C6.39942 8.68333 6.75273 8.80265 7.09809 8.95114C7.99696 9.33826 8.78313 9.86856 9.45794 10.5427C10.1321 11.2169 10.6631 12.0037 11.0495 12.9026C11.198 13.2473 11.3173 13.6012 11.4088 13.9645C11.4386 14.0831 11.5453 14.1667 11.6673 14.1667C11.79 14.1667 11.896 14.0831 11.9258 13.9645C12.0173 13.6012 12.1366 13.2479 12.2851 12.9026C12.6722 12.0037 13.2025 11.2175 13.8767 10.5427C14.5508 9.86856 15.3377 9.3376 16.2365 8.95114C16.5812 8.80265 16.9352 8.68333 17.2985 8.59186C17.4171 8.56203 17.5007 8.4553 17.5007 8.33333C17.5007 8.2107 17.4171 8.10464 17.2985 8.07481C16.9352 7.98333 16.5819 7.86402 16.2365 7.71553Z" stroke="currentColor" strokeWidth="1.2" />
  </svg>
);

const GeminiSettingsItemIcon: React.FC<{ item: GeminiSettingsItem }> = ({ item }) => {
  if (item.iconFamily === 'spark-settings') return <GeminiSparkSettingsIcon />;
  if (item.iconFamily === 'custom') {
    if (item.icon === 'agent') return <AgentIcon size={19} className="ml-[2px] mr-[2px] shrink-0" />;
    if (item.icon === 'github') return <Github size={20} strokeWidth={2.2} className="ml-[2px] mr-[2px]" />;
    if (item.icon === 'discord') return <DiscordIcon size={21} strokeWidth={1.8} className="ml-[1px] mr-[2px]" />;
  }

  return (
    <MaterialSymbol
      name={item.icon}
      family={(item.iconFamily ?? 'luminous') as any}
      size={24}
      weight={300}
      roundness={100}
      opticalSize={24}
    />
  );
};

/*
 * The same glyphs in Gemini's bottom sheet: `lm-icon-xl`, a 28px glyph at weight 260 over a
 * 24px slot, except the three rows it draws at `lm-icon-l` (24px, weight 300).
 */
const GEMINI_SHEET_SMALL_ICONS = new Set(['limits', 'skills', 'gems']);

const GeminiSheetItemIcon: React.FC<{ item: GeminiSettingsItem }> = ({ item }) => {
  if (item.iconFamily === 'spark-settings') return <GeminiSparkSettingsIcon />;
  if (item.iconFamily === 'custom') {
    if (item.icon === 'agent') return <AgentIcon size={24} className="shrink-0" />;
    if (item.icon === 'github') return <Github size={24} strokeWidth={1.8} />;
    if (item.icon === 'discord') return <DiscordIcon size={24} strokeWidth={1.6} />;
  }
  const small = GEMINI_SHEET_SMALL_ICONS.has(item.id);
  return (
    <MaterialSymbol
      name={item.icon}
      family={(item.iconFamily ?? 'luminous') as any}
      size={small ? 24 : 28}
      weight={small ? 300 : 260}
      roundness={100}
      opticalSize={small ? 24 : 28}
    />
  );
};

/*
 * Angular Material's own `svg.mat-mdc-menu-submenu-icon`, read off Gemini's Theme row.
 * The triangle itself was already right; its BOX and COLOUR were not:
 *
 *   <svg viewBox="0 0 5 10"><polygon points="0,0 5,5 0,10"/></svg>
 *   width: 24px; padding: 0 0 0 12px;   -> 36px slot, measured x=256 right=292
 *   height: 10px
 *   fill: rgb(196, 199, 197)
 *
 * So it is a 24px-wide box with a 12px lead-in, not the 5px sliver this drew, and it is
 * DIMMER than the label beside it (#c4c7c5 against #e6e6e6) — which `fill-current` could
 * never produce, since it inherits the row's own colour.
 *
 * `box-content` is load-bearing: Tailwind's preflight makes every element `border-box`, so
 * `w-6 pl-3` alone would give a 24px total with 12px of padding eaten out of it (content 12)
 * instead of the measured 24 + 12 = 36.
 *
 * The viewBox stays 5x10 against a 24x10 box, so the glyph letterboxes to its natural 5px
 * width and centres in the slot — exactly as it does in Gemini, same svg, same box.
 */
const GeminiSubmenuArrow: React.FC<{ isLight?: boolean }> = ({ isLight = false }) => (
  <svg aria-hidden="true" focusable="false" className={`box-content block h-[10px] w-6 shrink-0 pl-3 ${isLight ? 'fill-[#444746]' : 'fill-[#c4c7c5]'}`} viewBox="0 0 5 10">
    <polygon points="0,0 5,5 0,10" />
  </svg>
);

/*
 * Settings > Theme, measured off Gemini's live submenu.
 *
 * Unlike the top-right conversation menu (a `gem-menu` in a plain popover, which does NOT
 * animate), this one IS a `.mat-mdc-menu-panel` — `.lm-menu-theme` — so Material's own
 * enter/exit pair applies to it, the same pair the settings pane and the Recents row menu
 * already use here. Verified per-frame, not assumed:
 *
 *   enter  _mat-menu-enter  120ms cubic-bezier(0, 0, 0.2, 1)  scale(.8)/opacity 0 -> none/1
 *   exit   _mat-menu-exit   100ms linear, 25ms delay          opacity 1 -> 0, NO transform
 *
 * `transform-origin` measured `left top` here, NOT the settings pane's `0 100%`: this panel
 * hangs off the right of its trigger row and grows down-right, where the pane grows upward.
 *
 * Geometry, all of it authored rather than derived:
 *   panel   240x124 at (300, 373.21), radius 20, padding 8, bg rgb(31,31,31),
 *           shadow rgba(0,0,0,.28) 0 0 20px, colour rgb(227,227,227)
 *   rows    3 x `role="menuitemradio"`, 224x36, padding 0 8px, radius 12, gap 0
 *   hover   rgba(230,230,230,.08)
 *   label   13px/17px/400 rgb(230,230,230), flex 1 1 0%, white-space nowrap
 *   check   ONLY on the selected row: 24x24 box, 20px Luminous `check`, margin-right 8
 *
 * The 240px width is AUTHORED, not content-derived — the opposite of the conversation menu.
 * Proof: the three labels measure 44.13 / 30.31 / 28.31 natural against a 240px box, and
 * all three rows report clientWidth === scrollWidth === 224. Sizing this to its content
 * would collapse it to about a third of Gemini's.
 *
 * The check's 8px right margin is what makes the two label widths differ, and the
 * arithmetic closes exactly: content 208 = label 176 + icon 24 + margin 8 on the checked
 * row, and 208 = label alone on the other two.
 */

const GEMINI_THEME_STORAGE_KEY = 'willow_theme';

const GEMINI_THEME_OPTIONS: { id: GeminiThemeChoice; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

/*
 * 25ms delay + 100ms duration. The panel must outlive `isOpen` by the FULL 125ms: at 100ms
 * the fade is only three-quarters done (opacity .25), so unmounting there pops it off screen
 * while it is still clearly visible. Gemini's own node was measured leaving the DOM 145ms
 * after the close was triggered — 125ms plus a frame.
 */
const GEMINI_MAT_MENU_EXIT_MS = 125;

const GEMINI_THEME_ACCENT_COLORS = [
  { id: 'green', label: 'Willow Green', hex: '#4a7c59' },
  { id: 'blue', label: 'Blue', hex: '#3b82f6' },
  { id: 'purple', label: 'Purple', hex: '#8b5cf6' },
  { id: 'lilac', label: 'Lilac', hex: '#c084fc' },
  { id: 'pink', label: 'Pink', hex: '#ec4899' },
  { id: 'teal', label: 'Teal', hex: '#14b8a6' },
] as const;

const GeminiThemeSubmenu: React.FC<{
  phase: 'open' | 'closing';
  top: number;
  value: GeminiThemeChoice;
  activeColor: string;
  isLight?: boolean;
  onSelect: (value: GeminiThemeChoice) => void;
  onSelectColor: (colorId: string) => void;
  onKeepOpen: () => void;
  onLeave: () => void;
}> = ({ phase, top, value, activeColor, isLight = false, onSelect, onSelectColor, onKeepOpen, onLeave }) => (
  <div
    role="menu"
    aria-label="Theme"
    onMouseEnter={onKeepOpen}
    onMouseLeave={onLeave}
    className={`${phase === 'closing' ? 'willow-mat-menu-exit' : 'willow-mat-menu-enter'} pointer-events-auto absolute z-[101] w-[240px] rounded-[20px] ${
      isLight ? 'bg-[#ffffff] text-[#1f1f1f] shadow-[0_0_20px_rgba(0,0,0,0.04)]' : 'bg-[#1f1f1f] text-[#e3e3e3] shadow-[0_0_20px_rgba(0,0,0,0.28)]'
    } p-2`}
    style={{
      top,
      /*
       * Measured left 300 against a parent whose right edge is 308 — an 8px overlap, which
       * is exactly the parent's padding. So the panel butts against the parent's CONTENT
       * edge, not its border edge, and the same 8px accounts for the -8px on `top`.
       */
      left: 'calc(100% - 8px)',
      transformOrigin: 'left top',
      pointerEvents: phase === 'closing' ? 'none' : undefined,
    }}
  >
    {GEMINI_THEME_OPTIONS.map((option) => (
      <button
        key={option.id}
        type="button"
        role="menuitemradio"
        aria-checked={value === option.id}
        onClick={() => onSelect(option.id)}
        className={`flex h-9 w-full items-center rounded-xl px-2 text-left transition-colors ${
          isLight ? 'hover:bg-[rgba(0,0,0,0.06)]' : 'hover:bg-[rgba(230,230,230,0.08)]'
        }`}
      >
        {/*
          * `.gem-menu-item-label`: 13/17/400 at `"wdth" 92`, and `flex: 1 1 0%` — the label
          * absorbs the row, so the check is pushed to the trailing edge rather than being
          * positioned. Measured 176px wide on the checked row vs 208 unchecked; the 32px
          * difference IS the 24px glyph box plus its 8px margin.
          */}
        <span
          className={`min-w-0 flex-1 whitespace-nowrap text-[13px] leading-[17px] font-normal ${
            isLight ? 'text-[#1f1f1f]' : 'text-[#e6e6e6]'
          }`}
          style={{
            fontFamily: '"Google Sans Flex", "Google Sans", "Helvetica Neue", sans-serif',
            fontVariationSettings: '"ROND" 0, "slnt" 0, "wdth" 92, "wght" 400',
          }}
        >
          {option.label}
        </span>
        {value === option.id && (
          <MaterialSymbol
            name="check"
            family="luminous"
            size={20}
            weight={320}
            roundness={100}
            opticalSize={20}
            className={`mr-2 ${isLight ? 'text-[#1f1f1f]' : 'text-[#e6e6e6]'}`}
            /* 20px glyph in a 24px box — MaterialSymbol ties the two together by default. */
            style={{ width: 24, height: 24, lineHeight: '24px' }}
          />
        )}
      </button>
    ))}
    <div className="mt-1 mb-1 flex h-6 w-full items-center justify-between px-2">
      {GEMINI_THEME_ACCENT_COLORS.map((option) => {
        const isSelected = activeColor === option.id;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={isSelected}
            aria-label={option.label}
            title={option.label}
            onClick={() => onSelectColor(option.id)}
            style={{ backgroundColor: option.hex }}
            className={`relative flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 hover:scale-110 active:scale-95 ${
              isSelected ? 'scale-105' : ''
            }`}
          >
            {isSelected && (
              <span className={`h-2.5 w-2.5 rounded-full bg-[#1f1f1f] ${isLight ? '!bg-[#ffffff]' : ''}`} />
            )}
          </button>
        );
      })}
    </div>
  </div>
);

const GEMINI_SIDEBAR_POSITION_MOTION = '300ms cubic-bezier(0.2, 0, 0, 1)';
const GEMINI_SIDEBAR_SURFACE_MOTION = '300ms cubic-bezier(0.2, 0, 0, 1)';

const SidebarGlyph: React.FC<{ name: string; className?: string }> = ({ name, className = '' }) => (
  <span
    aria-hidden="true"
    className={`luminous-symbols inline-flex shrink-0 items-center justify-center ${className}`}
    style={{
      fontFamily: "'Luminous Symbols', sans-serif",
      fontWeight: 330,
      fontVariationSettings: '"FILL" 0, "wght" 330, "GRAD" 0, "opsz" 20, "ROND" 100',
    }}
  >
    {name}
  </span>
);

const GeminiSettingsMenu: React.FC<GeminiSettingsMenuProps> = ({ isOpen, isCollapsed, onClose, onSettingsClick, triggerRef }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const themeRowRef = useRef<HTMLElement | null>(null);
  const { workspaceColor, setWorkspaceColor } = useAuth();
  const experiments = useStore(experimentsStore);
  const { location, status: locationStatus, error: locationError } = useStore(locationStore);
  /*
   * Both lines of the location row, for every state it has.
   *
   * "Not set" is the honest default and the one a fresh profile sees: Willow has
   * no location until the user grants one, and the second line says so rather
   * than leaving a bare heading that reads like a failure.
   */
  const locationRow = useMemo(() => {
    if (locationStatus === 'locating') {
      return { title: 'Finding your location…', detail: 'Waiting for this device', known: false };
    }
    if (locationStatus === 'denied' || locationStatus === 'unavailable') {
      return {
        title: locationStatus === 'denied' ? 'Location not shared' : 'Location unavailable',
        detail: locationError ?? '',
        known: false,
      };
    }
    if (location) {
      return {
        title: location.label,
        detail: location.approximate ? 'Approximate, from this device' : 'From this device',
        known: true,
      };
    }
    return { title: 'Location not set', detail: 'Willow does not know where you are', known: false };
  }, [location, locationStatus, locationError]);
  const items = useMemo(
    () => GEMINI_SETTINGS_ITEMS.filter((item) => !item.requiresExperiment || experiments[item.requiresExperiment]),
    [experiments],
  );

  // Gemini's pane does not vanish on close: `_mat-menu-exit` fades it over 100ms while
  // Angular keeps the node mounted, then removes it. Unmounting on `!isOpen` skips that
  // entirely, so the close is tracked as a third state and the node outlives `isOpen`.
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>(isOpen ? 'open' : 'closed');
  const wasOpen = useRef(isOpen);

  /*
   * The Theme flyout gets the same three-phase treatment as the pane itself, and for the
   * same measured reason — it is a `.mat-mdc-menu-panel`, so it fades out over 100ms after
   * a 25ms delay rather than disappearing.
   *
   * `top` is carried in state because it is measured off the trigger ROW, not the pane:
   * Gemini put the panel at the row's top minus 8px, so it cannot be a constant here (the
   * Theme row's offset within the pane depends on how many rows precede it).
   */
  const [themePhase, setThemePhase] = useState<'closed' | 'open' | 'closing'>('closed');
  const [themeTop, setThemeTop] = useState(0);
  const themeCloseTimer = useRef<number | null>(null);
  const { themeChoice, isLight, setThemeChoice } = useThemeMode();
  // At <=960px Gemini shows this pane as a bottom sheet instead; see SettingsSheet.
  const isCompact = useCompactViewport();

  const activeColor = workspaceColor;

  const handleColorSelect = (colorId: string) => {
    void setWorkspaceColor(colorId as typeof workspaceColor).catch(() => {
      /* offline: this device keeps the colour regardless */
    });
  };

  const cancelThemeClose = () => {
    if (themeCloseTimer.current !== null) {
      window.clearTimeout(themeCloseTimer.current);
      themeCloseTimer.current = null;
    }
  };

  /*
   * Opening is instant, closing is deferred by the exit's own length. Hovering off the
   * Theme row and onto the flyout would otherwise close it before the pointer arrives —
   * the two are separate elements with a gap between them, so a bare mouseleave/mouseenter
   * pair has no overlap. The flyout's own `onMouseEnter` cancels the pending close.
   */
  const openThemeSubmenu = (row: HTMLElement) => {
    cancelThemeClose();
    themeRowRef.current = row;
    const pane = menuRef.current;
    /*
     * `offsetTop` rather than a client rect: the row's offsetParent is the wrapper (the pane
     * itself is static), and offsetTop is a LAYOUT value, so it is immune to the scale(.8)
     * the pane is still carrying if the pointer arrives mid-enter. A rect would be measured
     * against the shrunken pane and place the flyout too high. Scrolling is not in offsetTop
     * at all, hence the explicit scrollTop term.
     */
    setThemeTop(row.offsetTop - (pane ? pane.scrollTop : 0) - 8);
    setThemePhase('open');
  };

  const closeThemeSubmenu = () => {
    cancelThemeClose();
    setThemePhase((current) => (current === 'open' ? 'closing' : current));
    themeCloseTimer.current = window.setTimeout(() => {
      setThemePhase((current) => (current === 'closing' ? 'closed' : current));
      themeCloseTimer.current = null;
    }, GEMINI_MAT_MENU_EXIT_MS);
  };

  const keepThemeOpen = () => {
    cancelThemeClose();
    setThemePhase((current) => (current === 'closing' ? 'open' : current));
  };

  const handleThemeSelect = (next: GeminiThemeChoice) => {
    setThemeChoice(next);
    try {
      window.localStorage.setItem(GEMINI_THEME_STORAGE_KEY, next);
    } catch {
      /* private mode / quota — the selection still applies for this session */
    }
  };

  useEffect(() => cancelThemeClose, []);

  useEffect(() => {
    if (isOpen) {
      setPhase('open');
    } else if (wasOpen.current) {
      setPhase('closing');
      // Matches the measured 100ms exit exactly. `animationend` would be more robust but
      // never fires under `prefers-reduced-motion`, where the animation is suppressed.
      const timer = window.setTimeout(() => setPhase('closed'), 100);
      wasOpen.current = false;
      // The flyout cannot outlive its own pane, and it has no exit of its own to play here
      // — the pane fading takes it with it.
      cancelThemeClose();
      setThemePhase('closed');
      return () => window.clearTimeout(timer);
    }
    wasOpen.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    // The sheet is portalled out of `containerRef` and closes itself.
    if (!isOpen || isCompact) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef?.current?.contains(target)) return;
      if (containerRef.current && !containerRef.current.contains(target)) onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, isCompact, onClose, triggerRef]);

  const handleItemClick = (item: GeminiSettingsItem) => {
    if (item.url) {
      window.open(item.url, '_blank', 'noopener,noreferrer');
      onClose();
      return;
    }
    if (item.action === 'settings') {
      onClose();
      onSettingsClick?.(item.id);
    }
  };

  if (isCompact) {
    // Gemini's sheet keeps the desktop rows but splits the trailing-arrow links into a group
    // of their own, the way it sets Help apart from the rest.
    const toRow = (item: GeminiSettingsItem): SettingsSheetRow => ({
      id: item.id,
      label: item.label,
      icon: <GeminiSheetItemIcon item={item} />,
      trailingArrow: item.trailingArrow,
      opensTheme: item.submenu === 'theme',
      // Gemini's memory row is `gds-label-l` where the rest are body type: measured 184px vs 193.
      labelStyle: item.id === 'memory' ? { fontVariationSettings: '"ROND" 0, "slnt" 0, "wdth" 92, "wght" 370' } : undefined,
      onSelect: () => handleItemClick(item),
    });
    const isLink = (item: GeminiSettingsItem) => item.trailingArrow && !item.submenu;
    return (
      <SettingsSheet
        isOpen={isOpen}
        isLight={isLight}
        onClose={onClose}
        groups={[items.filter((item) => !isLink(item)).map(toRow), items.filter(isLink).map(toRow)]}
        theme={{
          value: themeChoice,
          options: GEMINI_THEME_OPTIONS,
          onSelect: (id) => handleThemeSelect(id as GeminiThemeChoice),
          colors: GEMINI_THEME_ACCENT_COLORS,
          activeColor,
          onSelectColor: handleColorSelect,
        }}
        location={{
          title: locationRow.title,
          detail: locationRow.detail,
          action: locationStatus === 'locating' ? 'Locating…' : location ? 'Update location' : 'Set location',
          actionDisabled: locationStatus === 'locating',
          onAction: () => { void requestUserLocation(); },
        }}
      />
    );
  }

  if (phase === 'closed') return null;

  return (
    /*
     * The pane is `overflow-y-auto` (it can outgrow the viewport), and an overflow scroller
     * CLIPS its children — so a flyout rendered inside it would be cut off at the pane's
     * right edge, which is precisely where this one is supposed to start. Gemini sidesteps
     * this by putting the submenu in its own `.cdk-overlay-pane`, a sibling.
     *
     * Same shape here: a wrapper owns the placement, the pane and the flyout are siblings
     * inside it. The wrapper is a zero-size positioning anchor with no paint of its own, so
     * the pane's measured geometry is unchanged — `left`/`bottom` simply moved up one level,
     * and the flyout's `calc(100% - 8px)` resolves against the pane's width because the
     * wrapper is `w-[300px]` too.
     */
    <div
      ref={containerRef}
      className="pointer-events-none absolute z-[100] w-[300px]"
      style={{
        left: isCollapsed ? '52px' : 'calc(100% - 44px)',
        bottom: isCollapsed ? '94px' : '50px',
      }}
    >
      <div
        ref={menuRef}
        role="menu"
        aria-label="Settings"
        onScroll={(e) => {
          if (themePhase === 'open' && themeRowRef.current) {
            setThemeTop(themeRowRef.current.offsetTop - e.currentTarget.scrollTop - 8);
          }
        }}
        className={`${phase === 'closing' ? 'willow-mat-menu-exit' : 'willow-mat-menu-enter'} pointer-events-auto relative w-[300px] max-h-[calc(100vh-16px)] overflow-y-auto rounded-[20px] bg-[#1f1f1f] p-2 text-[#e6e6e6] shadow-[0_0_20px_rgba(0,0,0,0.28)] ${
          isLight ? '!bg-[#ffffff] !text-[#1f1f1f] !shadow-[0_0_20px_rgba(0,0,0,0.04)] border border-black/5' : ''
        }`}
        style={{
          // Measured `0px <height>` on Gemini's pane: bottom-left, matching its upward growth.
          transformOrigin: '0 100%',
          // The exit is opacity-only, so the pane must not swallow clicks while it fades.
          pointerEvents: phase === 'closing' ? 'none' : undefined,
        }}
      >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          aria-label={item.label}
          aria-haspopup={item.submenu ? 'menu' : undefined}
          aria-expanded={item.submenu ? themePhase === 'open' : undefined}
          onClick={(event) => {
            if (item.submenu === 'theme') {
              if (themePhase === 'open') {
                closeThemeSubmenu();
              } else {
                openThemeSubmenu(event.currentTarget);
              }
              return;
            }
            handleItemClick(item);
          }}
          /*
           * Hover, not click: Gemini's row is a `mat-mdc-menu-item-submenu-trigger`, which
           * opens on hover. Every OTHER row closes it, which is what makes moving down the
           * list dismiss the flyout — measured as `_mat-menu-exit` firing the moment the
           * pointer landed on the next row.
           */
          onMouseEnter={(event) => {
            if (item.submenu === 'theme') openThemeSubmenu(event.currentTarget);
            else closeThemeSubmenu();
          }}
          className={`group/settings-item flex h-9 w-full items-center overflow-hidden rounded-xl px-2 text-left font-['Google_Sans_Flex','Google_Sans_Text','Google_Sans',sans-serif] text-[13px] font-normal transition-colors ${
            isLight ? 'text-[#1f1f1f] hover:bg-[rgba(0,0,0,0.06)]' : 'text-[#e6e6e6] hover:bg-[rgba(230,230,230,0.08)]'
          }`}
        >
          <GeminiSettingsItemIcon item={item} />
          <span className="ml-2 min-w-0 flex-1 truncate">{item.label}</span>
          {item.trailingArrow && <GeminiSubmenuArrow isLight={isLight} />}
        </button>
      ))}
      {/*
        * Gemini's two location rows, measured off its own pane:
        *
        *   .location-menu-item-container .location-icon {
        *     width: .5625rem; height: .5625rem; font-size: .5625rem;   -> 9px
        *     color: var(--lumi-sys-color--on-surface);
        *     margin-inline-end: var(--gem-sys-spacing--m);             -> 12px
        *     flex-shrink: 0 }
        *   .location-update-item .location-icon-spacer { visibility: hidden }
        *
        * The glyph is `circle` in Google Symbols with `"FILL" 1` — a small SOLID dot,
        * not the 24px outlined ring this used to draw. The second row repeats the same
        * dot purely as a spacer and hides it, which is how "Update location" lines up
        * with the text above; an `ml-8` text indent was the previous stand-in and did
        * not actually match (dot 9 + gap 12 = 21px, measured x=260 -> text x=281).
        *
        * Rows: about-item 54px tall, padding 8px; update-item 36px, padding 0 8px;
        * both radius 12px, text 13px. Name is --gem-sys-color--primary (#a8c7fa),
        * source #e6e6e6.
        *
        * The measurements are Gemini's; the CONTENT is not. Gemini reads a city off
        * the account's saved Maps places, which Willow has no access to, so these
        * rows are driven by `location-store` and start empty. They previously
        * displayed a hardcoded "Kolkata, West Bengal, India / Based on your places
        * (Home)" — copied in with the layout — which every install showed no matter
        * where its user was. The accent colour is now applied only to a real fix, so
        * the empty state does not read as data.
        */}
      <div role="menuitem" className="flex h-[54px] items-center overflow-hidden rounded-xl p-2 text-[13px]">
        <span
          aria-hidden="true"
          className={`mr-3 inline-flex h-[9px] w-[9px] shrink-0 items-center justify-center text-[9px] leading-[9px] ${isLight ? 'text-[#1f1f1f]' : 'text-[#e6e6e6]'}`}
          style={{
            fontFamily: "'Google Symbols', 'Material Symbols Rounded', sans-serif",
            fontVariationSettings: '"FILL" 1',
          }}
        >
          circle
        </span>
        <span className="min-w-0 leading-[17px]">
          <span className={`block truncate ${locationRow.known ? (isLight ? 'text-[color:var(--sync-0b57d0,#0b57d0)]' : 'text-[color:var(--sync-a8c7fa,#a8c7fa)]') : (isLight ? 'text-[#1f1f1f]' : 'text-[#e6e6e6]')}`}>
            {locationRow.title}
          </span>
          <span className={`block truncate ${isLight ? 'text-[#444746]' : 'text-[#e6e6e6]'}`}>{locationRow.detail}</span>
        </span>
      </div>
      <button
        type="button"
        role="menuitem"
        aria-label={location ? 'Update location' : 'Set location'}
        disabled={locationStatus === 'locating'}
        // Deliberately does not close the menu: the row above is what changes,
        // and dismissing it would hide the permission outcome the click asked for.
        onClick={() => { void requestUserLocation(); }}
        className={`flex h-9 w-full items-center overflow-hidden rounded-xl px-2 text-left text-[13px] ${
          isLight ? 'text-[#1f1f1f] hover:bg-[rgba(0,0,0,0.06)]' : 'text-[#e6e6e6] hover:bg-[rgba(230,230,230,0.08)]'
        } disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent`}
      >
        {/* Hidden, not absent: it reserves the 9px + 12px the row above spends on its dot. */}
        <span
          aria-hidden="true"
          className="mr-3 inline-flex h-[9px] w-[9px] shrink-0 items-center justify-center text-[9px] leading-[9px]"
          style={{ visibility: 'hidden' }}
        />
        <span className="min-w-0 truncate">
          {locationStatus === 'locating' ? 'Locating…' : location ? 'Update location' : 'Set location'}
        </span>
      </button>
      </div>

      {/*
        * A sibling of the pane, not a child — see the wrapper's note. It is mounted only
        * while it has a phase to play, so the closed state costs nothing.
        */}
      {themePhase !== 'closed' && (
        <GeminiThemeSubmenu
          phase={themePhase}
          top={themeTop}
          value={themeChoice}
          activeColor={activeColor}
          isLight={isLight}
          onSelect={handleThemeSelect}
          onSelectColor={handleColorSelect}
          onKeepOpen={keepThemeOpen}
          onLeave={closeThemeSubmenu}
        />
      )}
    </div>
  );
};

export type ViewType = 'home' | 'search' | 'agents' | 'design' | 'projects' | 'workbench' | 'personal-intelligence' | 'activity' | 'saved-info' | 'memory' | 'import-memory' | 'connected-apps' | 'customize' | 'models-api' | 'labs' | 'gems' | 'notebooks' | 'notebook-create' | 'notebook' | 'usage' | 'gemini-spark' | 'waifu' | 'library' | 'tasks' | 'scheduled' | 'download';

const SparkSidebarItem: React.FC<{
  label: string;
  /** A Luminous Symbols glyph name; ignored when `icon` is given. */
  symbol?: string;
  /** A 20px icon drawn in place of the glyph. */
  icon?: React.ReactNode;
  isCollapsed: boolean;
  active?: boolean;
  onClick?: () => void;
  /** A trailing control beside the row, revealed on hover like a Recents or Notebooks row's menu button. */
  actions?: React.ReactNode;
  keepActionsVisible?: boolean;
}> = ({ label, symbol, icon, isCollapsed, active = false, onClick, actions, keepActionsVisible = false }) => {
  const { isLight } = useThemeMode();
  const hasActions = actions != null && !isCollapsed;
  return (
  <div className="group/spark-row relative px-1.5 max-[960px]:px-2">
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      /*
       * `title` routes the collapsed label through <GlobalTooltips>, i.e.
       * Gemini's tooltip. `right` is measured: Gemini's bottom-left rail button
       * put its pane at "top: 777.6px; left: 278px; transform: translateX(8px)"
       * — left == anchor.right, so a left-edge icon button places right.
       */
      title={isCollapsed ? label : undefined}
      data-tooltip-position="right"
      className={`sidebar-item-row group/spark-item relative flex h-8 max-[960px]:h-11 items-center rounded-full outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-white/25 ${
        isLight
          ? `text-[#000000] hover:bg-black/[0.05] ${active ? 'is-active bg-[#f2f0f0]' : ''}`
          : `text-[#e6e6e6] hover:bg-[rgba(230,230,230,0.08)] ${active ? 'is-active bg-[#171717] max-[960px]:!bg-[#141414]' : ''}`
      } ${
        isCollapsed ? 'ml-1 mr-0 w-8 gap-0 px-1.5' : 'w-full gap-1.5 max-[960px]:gap-3 px-1.5 max-[960px]:px-4'
      }${hasActions ? ' pr-9 max-[960px]:pr-12' : ''}`}
    >
      <div className={`${isCollapsed ? 'h-5 w-5' : 'h-7 w-7'} flex items-center justify-center shrink-0 sidebar-item-icon-box`}>
        {icon != null ? (
          <span className="inline-flex transition-transform duration-200 group-active/spark-item:scale-90">{icon}</span>
        ) : (
          <MaterialSymbol
            family="luminous"
            name={symbol ?? ''}
            size={20}
            opticalSize={20}
            fill={active}
            className="transition-transform duration-200 group-active/spark-item:scale-90"
          />
        )}
      </div>
      {!isCollapsed && (
        <span className={`sidebar-item-label min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-left text-[13px] leading-[17px] max-[960px]:!text-[17px] max-[960px]:!leading-6 ${active ? 'font-medium text-white' : 'font-normal text-[#e6e6e6]'} max-[960px]:!text-[#e0e0e0]${active ? ' max-[960px]:!font-[540]' : ''} ${isLight ? '!text-[#1f1f1f]' : ''}`}>
          {label}
        </span>
      )}
    </button>
    {hasActions && (
      <div
        className={`absolute top-1/2 right-3 flex -translate-y-1/2 items-center max-[960px]:right-5 ${
          keepActionsVisible ? 'visible' : 'invisible group-hover/spark-row:visible group-focus-within/spark-row:visible'
        }`}
      >
        {actions}
      </div>
    )}
  </div>
  );
};

/**
 * A Spark sidebar section heading, hidden on the collapsed rail. Given `onToggle` it folds its section like the
 * Notebooks header (`SectionHeader`): the same chevron, revealed on hover, beside the title.
 */
const SparkSidebarHeading: React.FC<{
  label: string;
  isCollapsed: boolean;
  isExpanded?: boolean;
  onToggle?: () => void;
  controlsId?: string;
}> = ({ label, isCollapsed, isExpanded = true, onToggle, controlsId }) => {
  const { isLight } = useThemeMode();
  const className = `mx-3 mt-3 flex h-8 items-center px-1.5 max-[960px]:pl-2 text-[13px] font-normal leading-[17px] ${isLight ? 'text-black/55' : 'text-white/55'}`;
  if (isCollapsed) return onToggle ? <div aria-hidden="true" className="h-3 shrink-0" /> : null;
  if (!onToggle) return <div className={className}>{label}</div>;
  return (
    <button
      type="button"
      aria-label={`Toggle ${label}`}
      aria-expanded={isExpanded}
      aria-controls={controlsId}
      onClick={onToggle}
      className={`group/section w-[calc(100%-24px)] text-left outline-none ${className}`}
    >
      <span className="min-w-0 truncate">{label}</span>
      <span
        aria-hidden="true"
        className="luminous-symbols ml-1 inline-flex h-4 w-4 shrink-0 items-center justify-center text-[16px] leading-4 opacity-0 transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.2,0,0,1)] group-hover/section:opacity-100 group-focus-visible/section:opacity-100"
        style={{
          fontFamily: "'Luminous Symbols', sans-serif",
          fontWeight: 330,
          fontVariationSettings: '"FILL" 0, "wght" 330, "GRAD" 0, "opsz" 16, "ROND" 100',
        }}
      >
        {isExpanded ? 'keyboard_arrow_down' : 'keyboard_arrow_right'}
      </span>
    </button>
  );
};

/**
 * A bot row's ⋮ menu in the Spark sidebar: the Recents row menu's surface and placement (`handleMenuClick`), with the
 * bot's Pin, Rename and Delete from its open-dot menu. Deleting the open bot leaves it for the Bots tab first.
 */
const SparkDotRowMenu: React.FC<{ dot: SparkDot; isOpenDot: boolean; onOpenChange: (open: boolean) => void }> = ({ dot, isOpenDot, onOpenChange }) => {
  const { isLight } = useThemeMode();
  const name = sparkDotName(dot);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top?: number; bottom?: number; left: number; isAbove: boolean } | null>(null);
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const close = () => {
    setPosition(null);
    onOpenChangeRef.current(false);
  };

  useEffect(() => {
    if (!position) return undefined;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      close();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      close();
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position]);

  const open = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const menuHeight = 124; // 3 rows x 36 + 2 x 8 padding — for the flip test only
    const isAbove = window.innerHeight - rect.bottom < menuHeight;
    setPosition({ top: isAbove ? undefined : rect.bottom, bottom: isAbove ? window.innerHeight - rect.top : undefined, left: rect.left, isAbove });
    onOpenChangeRef.current(true);
  };

  const itemClass = `${GEMINI_MENU_ITEM_CLASS} ${isLight ? '!text-[#1f1f1f] hover:!bg-[rgba(0,0,0,0.06)]' : ''}`;
  const labelClass = `${GEMINI_MENU_LABEL_CLASS} ${isLight ? '!text-[#1f1f1f]' : ''}`;
  const symbolProps = { family: 'luminous' as const, size: 20, weight: 320, roundness: 100, opticalSize: 20, className: '!w-6 shrink-0' };

  return (
    <>
      {/*
        * The Recents row's trailing slot (`RecentChatRow`): a pinned bot rests on Gemini's 16px `push_pin` marker,
        * and the three-dot button replaces it on hover or while the menu is open, in the same 24x24 box.
        */}
      <div className="relative flex h-6 w-6 shrink-0 items-center justify-center">
        {dot.pinned && (
          <span
            className={`absolute inset-0 flex items-center justify-center pointer-events-none ${
              position ? 'hidden' : 'group-hover/spark-row:hidden group-focus-within/spark-row:hidden'
            }`}
          >
            <MaterialSymbol name="push_pin" family="luminous" size={16} weight={330} roundness={100} opticalSize={16} className={isLight ? 'text-[#1f1f1f]' : 'text-[#e6e6e6]'} />
          </span>
        )}
        <button
          ref={buttonRef}
          type="button"
          aria-label={`More options for ${name}`}
          aria-haspopup="menu"
          aria-expanded={position != null}
          onClick={() => (position ? close() : open())}
          className={`sidebar-row-menu-btn relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full p-0 ${
            isLight ? 'text-[#1f1f1f]' : 'text-[#e6e6e6]'
          } before:absolute before:inset-0 before:rounded-full before:bg-[rgb(196,199,197)] before:opacity-0 before:content-[''] hover:before:opacity-[0.08] ${
            position ? 'visible' : 'invisible group-hover/spark-row:visible group-focus-within/spark-row:visible'
          }`}
        >
          <MaterialSymbol name="more_vert" family="luminous" size={20} weight={320} roundness={100} opticalSize={20} className="relative" />
        </button>
      </div>
      {position &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Actions for ${name}`}
            className={`fixed z-[9999] box-border min-w-[150px] max-w-[280px] rounded-[20px] ${
              isLight ? 'bg-[#ffffff] text-[#1f1f1f] shadow-[0_0_20px_rgba(0,0,0,0.04)] border border-black/5' : 'bg-[#1f1f1f] text-[#e6e6e6] shadow-[0_0_20px_rgba(0,0,0,0.28)]'
            } p-2 ${position.isAbove ? 'origin-bottom-left' : 'origin-top-left'} willow-mat-menu-enter`}
            style={{
              ...(position.top !== undefined ? { top: `${position.top}px` } : {}),
              ...(position.bottom !== undefined ? { bottom: `${position.bottom}px` } : {}),
              left: `${position.left}px`,
            }}
          >
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                close();
                toggleSparkDotPin(dot.id);
              }}
            >
              <MaterialSymbol name={dot.pinned ? 'unpin' : 'push_pin'} {...symbolProps} />
              <span className={labelClass}>{dot.pinned ? 'Unpin' : 'Pin'}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                close();
                setDialog('rename');
              }}
            >
              <MaterialSymbol name="edit" {...symbolProps} />
              <span className={labelClass}>Rename</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                close();
                setDialog('delete');
              }}
            >
              <MaterialSymbol name="delete" {...symbolProps} />
              <span className={labelClass}>Delete</span>
            </button>
          </div>,
          document.body,
        )}
      {dialog === 'rename' && <DotRenameDialog dot={dot} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && (
        <DotDeleteDialog
          dot={dot}
          onClose={() => setDialog(null)}
          onDelete={() => {
            setDialog(null);
            if (isOpenDot) goToSparkDots();
            deleteSparkDot(dot.id);
          }}
        />
      )}
    </>
  );
};

interface SidebarProps {
  onSearchClick?: () => void;
  currentView: ViewType;
  onViewChange: (view: ViewType) => void;
  studioMode?: 'chat' | 'develop' | 'media';
  onModeChange?: (mode: 'chat' | 'develop' | 'media') => void;
  studioExperience: StudioExperience;
  onStudioExperienceChange: (experience: StudioExperience) => void;
  onSettingsClick?: (tabId?: string) => void;
  backgroundType?: 'waves' | 'lines' | 'solid';
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  hasActiveChat?: boolean;
  onNewChat?: () => void;
  isIncognito?: boolean;
  onIncognitoChat?: () => void;
  isHidden?: boolean;
  /** The open notebook, so its sidebar row renders active. */
  activeNotebookId?: string | null;
  onOpenNotebook?: (notebookId: string) => void;
  onSignInClick?: () => void;
  modelConfig?: any;
}

// ── Main component ──────────────────────────────────────────────────────────

export const Sidebar: React.FC<SidebarProps> = ({ 
  onSearchClick, 
  currentView, 
  onViewChange, 
  studioMode,
  onModeChange,
  studioExperience,
  onStudioExperienceChange,
  onSettingsClick, 
  backgroundType,
  isCollapsed,
  onToggleCollapse,
  hasActiveChat = false,
  onNewChat,
  isIncognito = false,
  onIncognitoChat,
  isHidden = false,
  activeNotebookId = null,
  onOpenNotebook,
  onSignInClick,
  modelConfig,
}) => {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { user, userProfile, loading: isAuthLoading, workspaceColor } = useAuth();
  const { isLight } = useThemeMode();
  const currentSparkLocation = useStore(sparkLocation);
  const sparkFolderState = useStore(sparkProjects);
  const { dots: sparkDotList } = useStore(sparkDots);
  const openDotId = currentSparkLocation.page === 'dots' ? currentSparkLocation.dotId : undefined;
  const isDotOnboardingOpen = useCreationStore((s) => s.onboardingOpen);
  const [isDotsSectionExpanded, setDotsSectionExpanded] = useState(true);
  const [openDotMenuId, setOpenDotMenuId] = useState<string | null>(null);
  // Two bots before "All bots" takes over. Pinned bots always stay listed, and at least one unpinned bot with them.
  const pinnedSidebarDots = sparkDotList.filter((dot) => dot.pinned);
  const unpinnedSidebarDots = sparkDotList.filter((dot) => !dot.pinned);
  const sidebarDots = [...pinnedSidebarDots, ...unpinnedSidebarDots.slice(0, Math.max(1, 2 - pinnedSidebarDots.length))];
  /*
   * True only on the render in which the rail opens or closes.
   *
   * The section folds (Projects, Recents) animate their height over 200ms, which
   * is right when you toggle a section by hand. It is wrong when the whole rail
   * collapses: the headers drop from 44px to 12px instantly and Notebooks
   * unmounts in one frame, so an eased fold alongside them means three chunks of
   * vertical space leaving on three different schedules — which reads as the
   * column shifting rather than folding.
   *
   * Computed during render, not in an effect, and that is the point: the new
   * `0fr` and `transition: none` have to land in the SAME commit, or the browser
   * has already started easing before the flag catches up.
   */
  const previousCollapsedRef = React.useRef(isCollapsed);
  const railJustToggled = previousCollapsedRef.current !== isCollapsed;
  React.useEffect(() => {
    previousCollapsedRef.current = isCollapsed;
  });
  /*
   * ...and landing in the same commit is necessary but not sufficient, which is
   * what the rail-opens case exposed: Projects' three rows slid down while the
   * rail widened, every time, while closing the rail was clean.
   *
   * `railJustToggled` is false again on the very next render, and opening the rail
   * schedules one before the browser has painted anything: NotebooksSection
   * mounts, the Recents rows mount, and the effects that arrive with them set
   * state. So the fold's inline style goes `0fr` + `none` -> `1fr` + `200ms` with
   * no style recalculation in between, and a transition only exists as far as the
   * browser is concerned when it can compare two recalculations. It never sees the
   * `none`. It sees a height change with a live 200ms transition, and eases it.
   * Closing the rail unmounts rather than mounts, so nothing re-renders in time
   * and the suppression holds by luck — hence one direction being fine.
   *
   * Projects is the section that shows it because its three rows stay mounted
   * while the rail is shut, only clipped, so the fold has a real 96px to reveal
   * from the first frame. Recents renders no rows at all until the rail is open.
   *
   * The suppression therefore has to survive real frames, not renders. Two of
   * them: the first only proves the style was recalculated, the second proves it
   * was painted. After that, restoring the transition compares `1fr` to `1fr` and
   * animates nothing.
   */
  const [railSettling, setRailSettling] = React.useState(false);
  React.useEffect(() => {
    setRailSettling(true);
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setRailSettling(false));
    });
    /*
     * A hidden tab produces no frames at all, so on its own the pair above would
     * never fire and the folds would stay unanimated for the rest of the session —
     * collapse the rail in a background tab, and hand-folding a section after
     * coming back would snap. The timer is the floor. It is clamped to a second or
     * worse while the tab is hidden, which costs nothing: there is nothing on
     * screen to ease until it is visible again, and one frame is all it takes.
     */
    const backstop = setTimeout(() => setRailSettling(false), 300);
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
      clearTimeout(backstop);
    };
  }, [isCollapsed]);
  /*
   * Both halves, and the order they fire in is why this is airtight. A child that
   * sets state from a layout effect re-renders before `previousCollapsedRef` has
   * been updated, so `railJustToggled` is still true. A child that sets state from
   * a passive effect is batched with the `setRailSettling(true)` above, because
   * child effects run before the parent's in the same flush. Anything later than
   * that is past the paint and harmless.
   */
  const railToggling = railJustToggled || railSettling;
  const {
    chatScopeId,
    localChats, 
    activeChatId, 
    selectLocalFSInboxChat, 
    isLocalFolderConnected,
    authorizeLocalFolder,
    deleteLocalFSChat,
    renameLocalFSChat,
    loadLocalFSChat,
    isInitializingLocalFS,
    isChatListHydrated,
    getChatTimestamp,
  } = useLocalFS();
  const historyVersion = useStore(taskHistoryVersion);
  const taskRows = useMemo(() => new Map(listTasks(chatScopeId).map(task =>
    [`/tasks/${task.id}`, { id: task.id, title: task.title, pinned: !!task.pinned, updated: task.updated,
      status: taskRun(chatScopeId, task.id) ? 'in-progress' as const : null }])), [chatScopeId, historyVersion]);

  const isChatOngoing = studioExperience === 'chat' && (!!activeChatId || hasActiveChat);
  const savedCatalogModels = useMemo(() => collectSavedModelsInCatalogOrder(modelConfig), [modelConfig]);
  const hasImageModels = useMemo(() => savedCatalogModels.some((m) => getModelCategory(m) === 'image'), [savedCatalogModels]);
  const hasVideoModels = useMemo(() => savedCatalogModels.some((m) => getModelCategory(m) === 'video'), [savedCatalogModels]);

  // Images and Videos light up instead of New chat while the new chat is on their page.
  const creationPage = useStore($chatCreationPage);

  useEffect(() => {
    if ((creationPage === 'images' && !hasImageModels) || (creationPage === 'videos' && !hasVideoModels)) {
      $chatCreationPageRequest.set('none');
    }
  }, [creationPage, hasImageModels, hasVideoModels]);
  const openCreationPage = (page: ChatCreationPage) => {
    if (isChatOngoing) {
      selectLocalFSInboxChat(null);
      if (onNewChat) onNewChat();
    }
    onViewChange('home');
    onModeChange?.('chat');
    $chatCreationPageRequest.set(page);
  };
  // The New chat row, and the logo and wordmark, which are Gemini's "New chat" link too.
  const startNewChat = () => {
    if (isChatOngoing) {
      selectLocalFSInboxChat(null);
      if (onNewChat) {
        onNewChat();
      }
    }
    if (creationPage) $chatCreationPageRequest.set('none');
    onViewChange('home');
    onModeChange?.('chat');
  };

  /*
   * Every Spark page renders at `currentView === 'home'`, and the rail keeps
   * listing them while a settings view such as Personalization is open. So a
   * Spark row has to test the view as well as the Spark location: reading the
   * location alone left the last-visited row highlighted behind Settings, since
   * `sparkLocation` remembers where Spark was rather than whether it is on
   * screen. The Chat rows already gate on `currentView` and so clear correctly.
   */
  const isSparkWorkspaceOpen = studioExperience === 'spark' && currentView === 'home';

  const [isScrolled, setIsScrolled] = useState(false);
  const [codeChatVersion, setCodeChatVersion] = useState(0);
  useEffect(() => {
    const refresh = () => setCodeChatVersion((version) => version + 1);
    window.addEventListener('willow_code_chats_updated', refresh);
    return () => window.removeEventListener('willow_code_chats_updated', refresh);
  }, []);
  // Resolve the Code-mode map ONCE per render. Asking per chat re-derived it per
  // row, and each derivation walks all of localStorage — the dominant cost of
  // painting a long Recents list. `codeChatVersion` is the invalidation signal.
  const codeChats = useMemo(
    () => readCodeChats(chatScopeId),
    [chatScopeId, codeChatVersion]
  );
  // Chats whose body has been examined for a legacy Code-mode marker. Backed by
  // localStorage via has/markScannedCodeChat, so the scan is once per chat EVER.
  // It used to live only in this ref, which meant every launch re-read every
  // chat body from disk — the "app lags while the chats load" symptom.
  const codeChatScannedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    codeChatScannedRef.current.clear();
  }, [chatScopeId]);
  const [isAtScrollEnd, setIsAtScrollEnd] = useState(true);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  /*
   * Gemini's rail cross-fades two lists on a toggle: collapsing fades the icon list (search at its
   * top) in over 150ms, expanding fades the labelled one in over 150ms after 100ms, both linear.
   * Willow's rows are one list that moves when the rail's search comes or goes, so the list fades
   * in on its new place by the same numbers. The drawer slides instead.
   */
  const railListRef = useRef<HTMLDivElement>(null);
  const railWasCollapsedRef = useRef(isCollapsed);
  useLayoutEffect(() => {
    if (railWasCollapsedRef.current === isCollapsed) return;
    railWasCollapsedRef.current = isCollapsed;
    const list = railListRef.current;
    if (!list || isCompactViewport() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    list.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, delay: isCollapsed ? 0 : 100, easing: 'linear', fill: 'backwards' });
  }, [isCollapsed]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    setIsScrolled(target.scrollTop > 5);
    setIsAtScrollEnd(target.scrollTop + target.clientHeight >= target.scrollHeight - 4);
    // Grow Recents as the floor comes into view. `growRecents` is declared below
    // but only ever invoked from a real scroll event, which is long after this
    // component has finished its first render.
    const distanceToBottom = target.scrollHeight - target.scrollTop - target.clientHeight;
    if (distanceToBottom <= RECENTS_GROW_THRESHOLD_PX) growRecents();
  };

  useLayoutEffect(() => {
    const target = scrollContainerRef.current;
    if (!target) return;

    const checkState = () => {
      setIsScrolled(target.scrollTop > 5);
      setIsAtScrollEnd(target.scrollTop + target.clientHeight >= target.scrollHeight - 4);
    };

    checkState();
    const observer = new ResizeObserver(checkState);
    observer.observe(target);
    if (target.firstElementChild) observer.observe(target.firstElementChild);

    return () => observer.disconnect();
  }, [currentView]);

  // Pinned chats persistence. The key format comes from the shared builder so it
  // cannot drift from the read the top-right conversation-actions menu does —
  // that menu reads pins; this component and `settings.json` write them, each
  // through `writePinnedChats`, so each hears the other.
  const pinnedChatsKey = pinnedChatsStorageKey(chatScopeId);
  const [pinnedChatState, setPinnedChatState] = useState<{ scopeId: string; chats: string[] }>(() => ({
    scopeId: chatScopeId,
    chats: [],
  }));
  // Never render the previous scope's pins during the effect-sized window
  // between a user/root/workspace switch and loading the new scoped key.
  const pinnedChats = pinnedChatState.scopeId === chatScopeId ? pinnedChatState.chats : NO_PINNED_CHATS;
  // A Set because the partition below tests membership once per chat, and the
  // rows test it again — O(n) `.includes()` per row made that quadratic.
  const pinnedChatSet = useMemo(() => new Set(pinnedChats), [pinnedChats]);
  useEffect(() => {
    const load = () => setPinnedChatState({ scopeId: chatScopeId, chats: readPinnedChats(chatScopeId) ?? [] });
    load();
    const onStorage = (event: StorageEvent) => {
      if (event.key === pinnedChatsKey) load();
    };
    const onChanged = (event: Event) => {
      if ((event as CustomEvent<{ chatScopeId?: string }>).detail?.chatScopeId === chatScopeId) load();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(PINNED_CHATS_CHANGED_EVENT, onChanged);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(PINNED_CHATS_CHANGED_EVENT, onChanged);
    };
  }, [pinnedChatsKey]);

  const togglePinChat = (chatId: string) => {
    const task = taskRows.get(chatId);
    if (task) { updateTask(chatScopeId, task.id, { pinned: !task.pinned }); return; }
    const next = pinnedChats.includes(chatId)
      ? pinnedChats.filter((c) => c !== chatId)
      : [...pinnedChats, chatId];
    setPinnedChatState({ scopeId: chatScopeId, chats: next });
    writePinnedChats(chatScopeId, next);
  };

  // Three-dot menu state
  const [menuActiveChat, setMenuActiveChat] = useState<string | null>(null);
  const [menuPosition, setMenuPosition] = useState<{ top?: number; bottom?: number; left: number; isAbove: boolean } | null>(null);
  const [shouldRenderMenu, setShouldRenderMenu] = useState(false);
  const [isMenuClosing, setIsMenuClosing] = useState(false);

  // Rename dialog state (replaced the inline row edit: Gemini's Recents menu
  // raises a "Rename this chat" dialog, measured 512 wide, field prefilled and
  // autofocused with the caret at the end, Rename pill disabled until the value
  // changes or is emptied).
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [shouldRenderRename, setShouldRenderRename] = useState(false);
  const [isRenameClosing, setIsRenameClosing] = useState(false);
  // The field is prefilled with what the row shows, not with the id, so the
  // de-duplicating " (2)" never surfaces. That makes this — not `editingChatId`
  // — the value "unchanged" is measured against, both for the Rename pill's
  // disabled state and for the Enter key.
  const renameBaseName = editingChatId ? taskRows.get(editingChatId)?.title ?? chatDisplayName(editingChatId) : '';
  const isRenameUnchanged = !editValue.trim() || editValue === renameBaseName;

  // Delete chat confirmation state
  const [chatToDelete, setChatToDelete] = useState<string | null>(null);
  const [shouldRenderDelete, setShouldRenderDelete] = useState(false);
  const [isDeleteClosing, setIsDeleteClosing] = useState(false);

  useLayoutEffect(() => {
    setMenuActiveChat(null);
    setShouldRenderMenu(false);
    setEditingChatId(null);
    setShouldRenderRename(false);
    setChatToDelete(null);
    setShouldRenderDelete(false);
  }, [chatScopeId]);

  const handleMenuClick = (e: React.MouseEvent, chat: string) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    // Measured: the pane butts directly against the trigger with NO gap. Opening
    // down, pane.y === trigger.bottom; opening up, pane.bottom === trigger.top
    // (transform-origin flips to `0px <height>px` accordingly). Anchoring the
    // upward case by `bottom` rather than `top - height` avoids guessing the
    // height, which is content-derived.
    const menuHeight = 16 + (taskRows.has(chat) ? 3 : 5) * 36;
    const spaceBelow = window.innerHeight - rect.bottom;
    const isAbove = spaceBelow < menuHeight;

    setMenuPosition({
      top: isAbove ? undefined : rect.bottom,
      bottom: isAbove ? window.innerHeight - rect.top : undefined,
      left: rect.left,
      isAbove,
    });
    setMenuActiveChat(chat);
    setShouldRenderMenu(true);
    setIsMenuClosing(false);
  };

  const triggerCloseMenu = () => {
    setIsMenuClosing(true);
    // Measured close: opacity hits 0 at ~118ms and the node is gone by ~125ms
    // (100ms linear + the 25ms delay the exit animation carries).
    setTimeout(() => {
      setShouldRenderMenu(false);
      setIsMenuClosing(false);
      setMenuActiveChat(null);
      setMenuPosition(null);
    }, 125);
  };

  const openRenameDialog = (chat: string) => {
    setEditingChatId(chat);
    setEditValue(taskRows.get(chat)?.title ?? chatDisplayName(chat));
    setShouldRenderRename(true);
    setIsRenameClosing(false);
  };

  /*
   * Measured close, sampled per frame off Gemini's own dialog: the surface never
   * animates out (`opacity: 1; transform: none` in every frame), only the backdrop
   * fades, and the node is removed mid-fade — long before the backdrop's 400ms
   * transition would finish.
   *
   * Bracketing the removal from both captures (frames straddle it, so each gives
   * an interval, not a point):
   *   Rename  fade starts 333.3-340.7, gone 407.4-434.5  ->  66.7-101.2ms
   *   Delete  fade starts 346.5-360.1, gone 410.0-428.8  ->  49.9- 82.3ms
   * The only span in both is 66.7-82.3, and MDC's authored
   * `$mdc-dialog-exit-duration` is 75ms — the counterpart of the 150ms
   * `$mdc-dialog-enter-duration` this dialog's surface transition already matches.
   * So 75, not a midpoint guess.
   */
  const triggerCloseRename = () => {
    setIsRenameClosing(true);
    setTimeout(() => {
      setShouldRenderRename(false);
      setIsRenameClosing(false);
      setEditingChatId(null);
    }, 125);
  };

  // handleRenameSave reads `editingChatId`/`editValue` off this render's closure,
  // so clearing the id in the same tick cannot disturb the in-flight save.
  const commitRename = () => {
    void handleRenameSave();
    triggerCloseRename();
  };

  const handleRenameSave = async () => {
    if (editingChatId && taskRows.has(editingChatId)) {
      if (editValue.trim()) updateTask(chatScopeId, taskRows.get(editingChatId)!.id, { title: editValue.trim() });
      return;
    }
    // Strip filesystem-illegal characters with the same regex every disk-name
    // path uses — the chat id IS the on-disk filename (Chats/<id>.json).
    // Sanitizing HERE keeps the dup-check, pin carry-over and code-chat
    // bookkeeping below in lock-step with the id the context actually writes
    // (renameLocalFSChat sanitizes too, as the last line of defense).
    const trimmed = editValue.replace(/[\/:*?"<>|]/g, '').trim();
    if (trimmed && trimmed !== editingChatId) {
      // `localChats`, never the notebook-filtered list Recents renders: the chat id
      // is the filename but the sync-record map is keyed by id alone, so two chats
      // may not share an id even sitting in two different folders.
      if (localChats.includes(trimmed)) {
        alert("A chat with this name already exists.");
        setEditingChatId(null);
        return;
      }
      const success = await renameLocalFSChat(editingChatId!, trimmed);
      if (!success) {
        alert("Failed to rename chat file.");
      } else if (pinnedChats.includes(editingChatId!)) {
        // The pin list stores chat ids (= names) — carry the pin across the
        // rename or the chat silently loses it.
        const next = pinnedChats.map((c) => (c === editingChatId ? trimmed : c));
        setPinnedChatState({ scopeId: chatScopeId, chats: next });
        writePinnedChats(chatScopeId, next);
      }
      if (success) {
        renameCodeChat(chatScopeId, editingChatId!, trimmed);
        // Carry the scan verdict to the new id, or the renamed chat's body gets
        // re-read from disk on the next launch for no reason.
        renameScannedCodeChat(chatScopeId, editingChatId!, trimmed);
      }
    }
    setEditingChatId(null);
  };

  const handleDeleteChat = (chat: string) => {
    setChatToDelete(chat);
    setShouldRenderDelete(true);
    setIsDeleteClosing(false);
    triggerCloseMenu(); // Close the 3-dot menu when deleting
  };

  /*
   * Raise these same two dialogs on behalf of the notebook page.
   *
   * A notebook's chat-row menu has its own Rename and Delete, and they are the very
   * dialogs above — measured identical in the menu recording (512x213 "Rename this
   * chat", 600x193 "Delete chat?"). Rather than duplicate them there, the notebook
   * page publishes a request and this consumes it, so there is still exactly one
   * implementation of each. See `chat-dialog-requests.ts`.
   */
  const pendingChatDialog = useStore($chatDialogRequest);
  useEffect(() => {
    if (!pendingChatDialog || pendingChatDialog.consumed) return;
    const handled = consumeChatDialogRequest();
    if (!handled) return;
    if (handled.kind === 'rename') openRenameDialog(handled.chatId);
    else handleDeleteChat(handled.chatId);
    // openRenameDialog/handleDeleteChat are stable setState wrappers, so the request
    // itself is the only real dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingChatDialog]);

  // Same 75ms measured hold as the Rename dialog — see triggerCloseRename.
  const triggerCloseDelete = () => {
    setIsDeleteClosing(true);
    setTimeout(() => {
      setShouldRenderDelete(false);
      setIsDeleteClosing(false);
      setChatToDelete(null);
    }, 125);
  };

  const confirmDeleteChat = async () => {
    if (chatToDelete) {
      // Dismiss first. Gemini's dialog node is gone ~75ms after the click, which
      // is nowhere near long enough to have waited on a disk delete — leaving it
      // up until `deleteLocalFSChat` resolves would read as a frozen dialog.
      // `chatToDelete` is read off this render's closure, so clearing the state
      // behind the 75ms hold cannot affect anything below.
      triggerCloseDelete();
      const task = taskRows.get(chatToDelete);
      if (task) {
        try {
          await deleteTask(chatScopeId, task.id);
          if (pathname === chatToDelete) navigate('/tasks', { replace: true });
        } catch (error) { alert(error instanceof Error ? error.message : String(error)); }
        return;
      }
      const success = await deleteLocalFSChat(chatToDelete);
      if (success) {
        unmarkCodeChat(chatScopeId, chatToDelete);
        // Also drop scan bookkeeping, so a future chat that reuses this id gets
        // examined rather than inheriting this one's "already scanned" verdict.
        forgetScannedCodeChat(chatScopeId, chatToDelete);
      }
      if (!success) {
        alert("Failed to delete chat file.");
      }
      // Drop any pin pointing at the deleted chat so it can't linger as a
      // stale entry in the pinned list.
      if (pinnedChats.includes(chatToDelete)) {
        const next = pinnedChats.filter((c) => c !== chatToDelete);
        setPinnedChatState({ scopeId: chatScopeId, chats: next });
        writePinnedChats(chatScopeId, next);
      }
    }
  };

  /*
   * The chat the notebook picker is open for, or null.
   *
   * Raised through the intent bus by both surfaces that offer "Add to notebook" —
   * the top-right conversation menu and a Recents row's own menu — so the dialog is
   * mounted exactly once, here, rather than once per surface.
   */
  const [notebookPickerChatId, setNotebookPickerChatId] = useState<string | null>(null);

  /*
   * Chat actions raised from outside the sidebar — currently the top-right
   * conversation-actions menu, which reproduces Gemini's Pin / Rename / Delete
   * rows for the open conversation.
   *
   * They are routed here rather than reimplemented there because this component
   * is the single writer for all of it: the scope-guarded pin list and its three
   * localStorage write sites, the rename dup-check and sanitizer, the pin carry
   * across a rename, and the Code-mode / scanned-chat id maps. A second writer
   * would have to keep every one of those in lock-step.
   *
   * The handlers are the same ones the row menu uses, unchanged.
   */
  useEffect(
    () =>
      onChatActionIntent(({ action, chatId }) => {
        if (action === 'pin') togglePinChat(chatId);
        else if (action === 'rename') openRenameDialog(chatId);
        else if (action === 'delete') handleDeleteChat(chatId);
        else if (action === 'notebook') setNotebookPickerChatId(chatId);
      }),
    // `togglePinChat` closes over `pinnedChats`, so a stale subscription would
    // toggle against an out-of-date list and drop concurrent pins.
    [pinnedChats, chatScopeId, pinnedChatsKey],
  );

  useEffect(() => {
    const handleClose = () => {
      if (shouldRenderMenu && !isMenuClosing) {
        triggerCloseMenu();
      }
    };
    window.addEventListener('click', handleClose);
    return () => window.removeEventListener('click', handleClose);
  }, [shouldRenderMenu, isMenuClosing]);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isSettingsMenuOpen, setIsSettingsMenuOpen] = useState(false);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const [recentsExpanded, setRecentsExpanded] = useState(true);

  // ── Recents windowing ──────────────────────────────────────────────────────

  /*
   * Chats that a notebook owns, which Recents does not list.
   *
   * A chat filed into a notebook belongs to that notebook's "Past chats" and its
   * file lives in `Notebooks/<name>/Chats/`, so leaving it in Recents as well would
   * show one conversation in two places with no hint that they are the same thing.
   *
   * **Display-only, and it has to stay that way.** `NotebookPage` validates its own
   * rows against the unfiltered `localChats` from the same context, so dropping
   * these ids any further down — out of the chat index, say — would empty every
   * notebook's list instead of just this one. The rename dup-check above stays
   * unfiltered for a harder reason: a chat id is its filename, but the sync-record
   * map is keyed by id alone, so ids must stay unique across every folder.
   *
   * Hydrated here rather than relying on the Notebooks section, which is unmounted
   * while the rail is collapsed — and which, mounting in the same commit, would let
   * a filed chat paint in Recents for a frame before its effect ran.
   */
  const notebooks = useStore(notebooksStore);
  useEffect(() => {
    hydrateNotebooks();
    return subscribeToNotebookWrites();
  }, []);

  // Gates the Agents and Design rows in the lower nav. See the comment there.
  const experiments = useStore(experimentsStore);
  const notebookChatIds = useMemo(() => {
    const owned = new Set<string>();
    for (const notebook of notebooks) for (const chatId of notebook.chatIds) owned.add(chatId);
    return owned;
  }, [notebooks]);

  // The context owns the deterministic newest-first order. Pinning is a stable
  // partition only; the sidebar must not independently reinterpret mtimes.
  const sortedChats = useMemo(() => {
    const pinned: string[] = [];
    const rest: string[] = [];
    for (const chat of localChats) {
      if (notebookChatIds.has(chat)) continue;
      (pinnedChatSet.has(chat) ? pinned : rest).push(chat);
    }
    if (!taskRows.size) return [...pinned, ...rest];
    // Chat ids are file names. A task URL can safely key a row even when titles match.
    const timestamp = (key: string) => taskRows.get(key)?.updated ?? getChatTimestamp(key);
    const merge = (chats: string[], pins: boolean) => {
      const keys = [...taskRows].filter(([, task]) => task.pinned === pins).map(([key]) => key);
      return [...(isChatListHydrated && isLocalFolderConnected ? chats : []), ...keys].sort((a, b) => timestamp(b) - timestamp(a));
    };
    return [...merge(pinned, true), ...merge(rest, false)];
  }, [localChats, pinnedChatSet, notebookChatIds, taskRows, getChatTimestamp, isChatListHydrated, isLocalFolderConnected]);

  // Each chat's status mark and the section's filter by them (Gemini's All, Ready, Needs attention,
  // In progress: `chat-status.ts`). A mark moves with turns and research runs, so both versions count.
  const statusFilter = useStore($chatStatusFilter);
  const chatStatusTick = useStore(chatStatusVersion);
  const chatTurnTick = useStore(chatTurnsVersion);
  const chatStatuses = useMemo(() => {
    const statuses = new Map<string, ChatStatus>();
    for (const chat of sortedChats) {
      const status = taskRows.has(chat) ? taskRows.get(chat)!.status : chatStatusOf(chatScopeId, chat);
      if (status) statuses.set(chat, status);
    }
    return statuses;
    // The two ticks are what change when a mark does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortedChats, chatScopeId, chatStatusTick, chatTurnTick]);
  const listedChats = useMemo(
    () => (statusFilter === 'ALL'
      ? sortedChats
      : sortedChats.filter((chat) => matchesChatStatusFilter(chatStatuses.get(chat) ?? null, statusFilter))),
    [sortedChats, chatStatuses, statusFilter],
  );

  const [recentsLimit, setRecentsLimit] = useState(RECENTS_INITIAL_COUNT);
  const [isGrowingRecents, setIsGrowingRecents] = useState(false);
  const growRecentsTimerRef = useRef<number | undefined>(undefined);

  // Reset the window when the list identity changes underneath us — a scope
  // switch shows a different user's chats, and leaving it grown would render
  // hundreds of rows on the first paint of the new scope. Deliberately NOT reset
  // on `localChats`: a rename or a new chat would collapse a list the user had
  // scrolled open.
  useEffect(() => {
    setRecentsLimit(RECENTS_INITIAL_COUNT);
  }, [chatScopeId, statusFilter]);

  // Pins are all hoisted to the front, so a user with 40 pins would otherwise see
  // a first window made entirely of pins and no actual recents. Counted over the
  // filtered list: a pinned chat that is now in a notebook is not hoisted here, so
  // it must not buy a slot either. Its pin is untouched and comes back with it.
  const visiblePinnedCount = useMemo(
    () => listedChats.reduce((count, chat) => (pinnedChatSet.has(chat) || taskRows.get(chat)?.pinned ? count + 1 : count), 0),
    [listedChats, pinnedChatSet, taskRows],
  );
  const effectiveRecentsLimit = recentsLimit + visiblePinnedCount;
  const hasMoreRecents = effectiveRecentsLimit < listedChats.length;

  const windowedChats = useMemo(() => {
    if (!hasMoreRecents) return listedChats;
    // Rows that must stay mounted regardless of where they sort:
    //   editingChatId  — the row being renamed. The rename dialog is a portal so
    //                    it would survive the row unmounting, but the row is what
    //                    the user is looking at behind it, and it re-sorts to the
    //                    top the moment the rename lands.
    //   menuActiveChat — the menu is NOT a portal but it IS rendered outside the
    //                    map, so it would survive as a menu floating next to
    //                    nothing.
    //   activeChatId   — otherwise the open chat loses its active highlight.
    const forced = new Set(
      [editingChatId, menuActiveChat, activeChatId, taskRows.has(pathname) ? pathname : null].filter((id): id is string => !!id)
    );
    // filter, not slice+concat: it preserves the context-owned order with no re-sort. A forced
    // row the status filter leaves out stays out: the filter is what the user asked to see.
    return listedChats.filter((chat, index) => index < effectiveRecentsLimit || forced.has(chat));
  }, [listedChats, effectiveRecentsLimit, hasMoreRecents, editingChatId, menuActiveChat, activeChatId, taskRows, pathname]);

  const growRecents = useEventCallback(() => {
    if (!hasMoreRecents || growRecentsTimerRef.current !== undefined) return;
    setIsGrowingRecents(true);
    // Appending is synchronous — the rows are already in memory, so there is
    // nothing to await. The delay is what makes the indicator legible: without
    // it the spinner would mount and unmount inside one frame and never be seen.
    // Same reasoning as the top progress bar's 280ms floor. The 240px threshold
    // above means the next chunk is requested well before the user reaches it.
    growRecentsTimerRef.current = window.setTimeout(() => {
      growRecentsTimerRef.current = undefined;
      setRecentsLimit((limit) => limit + RECENTS_CHUNK_SIZE);
      setIsGrowingRecents(false);
    }, RECENTS_SPINNER_MIN_MS);
  });
  useEffect(() => () => {
    if (growRecentsTimerRef.current !== undefined) window.clearTimeout(growRecentsTimerRef.current);
  }, []);

  // A later click wins over a check still reading an earlier one.
  const selectChatSequenceRef = useRef(0);
  // Stable handler identities for the memoized rows. Every one of these closes
  // over state that changes, so a plain arrow would defeat React.memo on the
  // whole list — which is the entire point of extracting RecentChatRow.
  const handleSelectChat = useEventCallback((chatId: string) => {
    if (taskRows.has(chatId)) {
      selectChatSequenceRef.current++;
      if (isCompactViewport() && !isCollapsed) onToggleCollapse();
      navigate(chatId);
      return;
    }
    onViewChange('home');
    /*
     * A chat that was started in Code reopens in Code.
     *
     * This used to fall through to chat mode like any other row, which is not
     * merely the wrong surface — the two UIs share nothing. It also degraded the
     * chat on disk: ChatView's load allow-list keeps none of the workbench's
     * fields, and its autosave then rewrites the file from React state, so the
     * first message erased `willowMode: 'code'` and even the badge on this row
     * went with it.
     *
     * `selectLocalFSInboxChat` is skipped on this path on purpose. It would make
     * the code chat the active chat, so the next switch to Chat mode would open
     * it there and reproduce exactly what this branch exists to prevent.
     *
     * The mode switch is App's, not this row's: the Search dialog opens chats too
     * and is rendered from StudioLayout with no access to those setters, so all
     * three doors publish the request and App routes it.
     *
     * A row with no marker that the backfill below has not read yet (its marker
     * is another scope's after a sign-in or sign-out, or it is below the window)
     * is read once first (`checkCodeChat`); a click on a chat already read is as
     * immediate as ever.
     */
    const sequence = ++selectChatSequenceRef.current;
    const open = (isCode: boolean) => {
      if (sequence !== selectChatSequenceRef.current) return;
      if (isCode) {
        requestCodeChatOpen(chatId);
        return;
      }
      onModeChange?.('chat');
      selectLocalFSInboxChat(chatId);
    };
    if (codeChats[chatId] === true || hasScannedCodeChat(chatScopeId, chatId)) {
      open(codeChats[chatId] === true);
      return;
    }
    void checkCodeChat(chatScopeId, chatId, loadLocalFSChat).then(open);
  });
  const handleMenuClickStable = useEventCallback(handleMenuClick);

  // Legacy Code-mode marker backfill.
  //
  // This reads FULL chat bodies, so it is scoped to the rows actually on screen
  // (plus the active chat) and grows with the window. It used to walk the entire
  // history: on the same per-chat operation queue the user's own click waits on,
  // that meant a large workspace spent minutes reading bodies nobody asked for,
  // and every chat open queued behind it. Chats below the fold are scanned when
  // the user scrolls to them.
  const scanCandidates = useMemo(() => {
    const visible = listedChats.slice(0, effectiveRecentsLimit).filter(chat => !taskRows.has(chat));
    if (activeChatId && !visible.includes(activeChatId) && sortedChats.includes(activeChatId)) {
      visible.push(activeChatId);
    }
    return visible;
  }, [listedChats, sortedChats, effectiveRecentsLimit, activeChatId, taskRows]);

  useEffect(() => {
    if (isInitializingLocalFS) return;
    let cancelled = false;
    let timer: number | undefined;
    // The id whose body read is in flight. On cancellation it is rolled back out
    // of `codeChatScannedRef` below — without that, a restart would filter it out
    // as "already scanned" while localStorage never recorded it, and its
    // Code-mode marker would be lost for the rest of the session. That matters
    // now in a way it did not before, because this effect legitimately restarts
    // whenever the window grows.
    let inFlight: string | null = null;
    // Deliberately NOT the memoized `codeChats`. This effect marks chats, which
    // invalidates that memo — depending on it would restart the scan on every
    // mark. The module-level cache makes this per-chat call O(1) anyway.
    const pending = scanCandidates.filter((chatId) =>
      !isCodeChat(chatScopeId, chatId) &&
      !codeChatScannedRef.current.has(chatId) &&
      !hasScannedCodeChat(chatScopeId, chatId)
    );
    const scanNext = async () => {
      // Legacy marker migration is intentionally lazy and bounded: never load
      // every full chat body concurrently just to paint the sidebar.
      for (const chatId of pending.splice(0, 2)) {
        codeChatScannedRef.current.add(chatId);
        inFlight = chatId;
        const messages = await loadLocalFSChat(chatId);
        if (cancelled) return;
        inFlight = null;
        if (isCodeChatBody(messages)) {
          // Old marker keys had no owner. The body check is the ownership
          // proof that makes adopting a matching legacy marker safe.
          if (!migrateVerifiedLegacyCodeChat(chatScopeId, chatId)) markCodeChat(chatScopeId, chatId);
        }
        // Record only AFTER the body was actually read. Marking before the await
        // would persist "scanned" for a chat whose read was cancelled mid-flight,
        // and its Code-mode marker would then never be recovered.
        markScannedCodeChat(chatScopeId, chatId);
      }
      if (!cancelled && pending.length > 0) timer = window.setTimeout(() => { void scanNext(); }, 100);
    };
    // Longer than the old 250ms: a chat opened right after mount should reach the
    // shared operation queue before any background body read does.
    timer = window.setTimeout(() => { void scanNext(); }, 1000);
    return () => {
      cancelled = true;
      if (inFlight) codeChatScannedRef.current.delete(inFlight);
      if (timer) window.clearTimeout(timer);
    };
  }, [scanCandidates, loadLocalFSChat, isInitializingLocalFS, chatScopeId]);

  const handleUserMenuToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsUserMenuOpen(!isUserMenuOpen);
    setIsSettingsMenuOpen(false);
  };

  const handleSettingsToggle = () => {
    // Gemini dismisses the drawer as its settings sheet comes up.
    if (isCompactViewport() && !isCollapsed && !isSettingsMenuOpen) onToggleCollapse();
    setIsSettingsMenuOpen((open) => !open);
    setIsUserMenuOpen(false);
  };

  useEffect(() => {
    // The desktop pane hangs off the rail; the <=960px sheet outlives the drawer it came from.
    if (!isCompactViewport()) setIsSettingsMenuOpen(false);
  }, [isCollapsed]);

  // Dynamic logo color filter based on workspace color
  const getLogoFilter = (color: string | null | undefined) =>
    getWorkspaceTheme(color).logoFilter;

  // Dynamically update favicon in the browser tab
  useEffect(() => {
    const updateFaviconColor = () => {
      const color = workspaceColor;
      const img = new Image();
      img.src = '/favicon-32x32.png';
      img.crossOrigin = 'anonymous';

      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 32;
        canvas.height = 32;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.filter = getWorkspaceTheme(color).logoFilter;
        ctx.drawImage(img, 0, 0, 32, 32);

        const dataURL = canvas.toDataURL('image/png');
        const links = document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]');
        links.forEach((link: any) => {
          link.href = dataURL;
        });
      };
    };

    updateFaviconColor();
  }, [workspaceColor]);

  // Gemini fades the expanded rail surface into the studio surface as it collapses.
  const expandedSidebarBgClass = isLight
    ? (backgroundType === 'waves' ? 'bg-white/90 backdrop-blur-xl' : 'bg-white')
    : (backgroundType === 'waves' ? 'bg-[#1f1f1f]/90 backdrop-blur-xl' : 'bg-[#1f1f1f]');
  const sidebarBgClass = isCollapsed
    ? 'bg-[var(--studio-surface)]'
    : expandedSidebarBgClass;

  const expandedGlowGradient = isLight
    ? (backgroundType === 'waves'
        ? 'linear-gradient(to bottom, rgba(255, 255, 255, 0.9) 15%, rgba(255, 255, 255, 0))'
        : 'linear-gradient(to bottom, #ffffff 15%, rgba(255, 255, 255, 0))')
    : (backgroundType === 'waves'
        ? 'linear-gradient(to bottom, rgba(31, 31, 31, 0.9) 15%, rgba(31, 31, 31, 0))'
        : 'linear-gradient(to bottom, #1f1f1f 15%, rgba(31, 31, 31, 0))');
  const collapsedGlowGradient = 'linear-gradient(to bottom, var(--studio-surface) 15%, transparent)';

  return (
    <aside
      className={`studio-sidebar ${isCollapsed ? 'studio-sidebar--collapsed' : 'studio-sidebar--expanded'} group relative h-screen ${sidebarBgClass} flex flex-col shrink-0 z-50 font-['Google_Sans_Flex','Google_Sans','Helvetica_Neue',sans-serif]`}
      style={{
        width: isHidden ? '0px' : `${isCollapsed ? STUDIO_SIDEBAR_COLLAPSED_WIDTH : STUDIO_SIDEBAR_EXPANDED_WIDTH}px`,
        // Keep min-width constant. A state-dependent min-width clamps the
        // interpolated width on expansion and makes the rail snap open.
        minWidth: '0px',
        transform: isHidden ? 'translateX(-100%)' : 'translateX(0)',
        opacity: isHidden ? 0 : 1,
        transition: `width ${GEMINI_SIDEBAR_POSITION_MOTION}, transform ${GEMINI_SIDEBAR_POSITION_MOTION}, opacity ${GEMINI_SIDEBAR_POSITION_MOTION}, background-color ${GEMINI_SIDEBAR_SURFACE_MOTION}`,
        willChange: 'width, background-color',
        pointerEvents: isHidden ? 'none' : 'auto'
      }}
    >
      {/*
        * Header geometry, measured on Gemini's rail rather than centred by eye:
        *
        *   .lr26 .side-nav-menu-button { margin-top: 8px; margin-inline-start: 8px;
        *                                 min-height: 40px }          -> (8, 8, 101.01, 40)
        *   sparkle button                                            -> (14, 12, 95.01, 32)
        *   .sparkle-image { height: 22px; width: 22px }              -> (15, 17, 22, 22)
        *   .gemini-sidenav-text { margin-inline: 8px; font-size: 17px }
        *                          weight 470, line-height 24px       -> (46, 16, 55.01, 24)
        *
        * So the two numbers that matter are: the glyph occupies x 15..37 / y 17..39, and
        * the wordmark's box starts at x=46 and spans y 16..40. `ml-[10px] mt-3` on a
        * 32px button puts a centred 22px glyph at exactly (15, 17) — and, conveniently,
        * centres the button in the 52px rail too ((10+42)/2 = 26 = 52/2), so the same
        * offset is correct collapsed and expanded and the glyph never shifts.
        * `ml-1 mt-4` then lands the wordmark at (46, 16).
        *
        * This was a 36px button centred in a 52px box with a 28px glyph — 1px left and
        * 2px high of Gemini, with the wordmark 4px further right and half a pixel large.
        *
        * Expanded, the logo and the wordmark are Gemini's "New chat" link, and the header's
        * buttons (Search chats, then Close sidebar) sit 8px from the top and the edge.
        * Collapsed, the logo is Gemini's 36px "Open sidebar" at (8, 10), whose 6px padding
        * keeps the glyph at the same (15, 17).
        */}
      <div className="relative flex h-[52px] min-w-[52px] shrink-0 items-start max-[960px]:h-[48px] max-[960px]:mt-2 max-[960px]:px-2">
        {isCollapsed ? (
          <SidebarOpenButton onClick={onToggleCollapse}>
            <img
              src={logo}
              alt="Logo"
              className="h-[22px] w-[22px] object-contain shrink-0"
              style={{ filter: getLogoFilter(workspaceColor) }}
            />
          </SidebarOpenButton>
        ) : (
          <button
            type="button"
            aria-label="New chat"
            onClick={() => {
              if (studioExperience === 'spark') onStudioExperienceChange('chat');
              startNewChat();
            }}
            className="willow-sidenav-brand ml-[14px] mt-3 flex shrink-0 cursor-pointer items-start py-1 outline-none focus-visible:ring-2 focus-visible:ring-white/25 max-[960px]:ml-4 max-[960px]:mt-2"
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center">
              <img
                src={logo}
                alt="Logo"
                className="h-[22px] w-[22px] object-contain shrink-0 transition-[filter,transform] duration-300 max-[960px]:!h-[28px] max-[960px]:!w-[28px] max-[960px]:max-w-none"
                style={{ filter: getLogoFilter(workspaceColor) }}
              />
            </span>
            <span
              className={`willow-sidenav-text ml-2 select-none overflow-hidden text-ellipsis whitespace-nowrap text-[17px] leading-6 text-[#e6e6e6] max-[960px]:ml-3 max-[960px]:text-[#e0e0e0] max-[960px]:!text-[20px] max-[960px]:!leading-6 ${isLight ? '!text-[#1f1f1f]' : ''}`}
              style={{
                fontFamily: '"Google Sans Flex", "Google Sans", "Helvetica Neue", sans-serif',
                fontWeight: 470
              }}
            >
              Willow
            </span>
          </button>
        )}

        {!isCollapsed && (
          <div className="willow-sidenav-header-buttons">
            <SidebarSearchButton placement="header" onClick={() => onSearchClick?.()} />
            <SidebarCloseButton onClick={onToggleCollapse} />
          </div>
        )}
      </div>

      {/* One persistent pill follows the rail width, so Chat/Spark visibly
          compresses into the compact switch instead of swapping in place. */}
      <div className="relative mt-1 mb-[12px] h-8 w-full shrink-0 overflow-hidden px-1.5 max-[960px]:mt-3 max-[960px]:mb-7 max-[960px]:h-8 max-[960px]:px-2">
        <div
          className={`sidebar-mode-switcher relative flex h-8 w-full items-center rounded-full p-[2px] ${
            isCollapsed ? 'bg-transparent' : (isLight ? 'bg-[#f2f0f0]' : 'bg-[#171717] max-[960px]:bg-[#141414]')
          }`}
          style={{ transition: `background-color ${GEMINI_SIDEBAR_SURFACE_MOTION}` }}
        >
          {/*
            * Gemini's `.app-tabs-slider`, verbatim from its authored rule:
            *
            *   .app-tabs-slider { position:absolute; top:.125rem; bottom:.125rem;
            *     border-radius: corner-full; background: surface-bright; z-index:0;
            *     transition: inset-inline-start .4s cubic-bezier(.25,1,.5,1),
            *                 width           .4s cubic-bezier(.25,1,.5,1) }
            *   .app-tabs-slider--chat  { inset-inline-start:.125rem; width:calc(50% - .125rem) }
            *   .app-tabs-slider--agent { inset-inline-start:50%;     width:calc(50% - .125rem) }
            *
            * It animates its INSET, not a transform, and over 400ms on an ease-out-quart
            * curve — not the 200ms cubic-bezier(0.2,0,0,1) translate this used to run.
            * The distinction is visible: the authored curve overshoots toward the end of
            * its travel and settles, where the old one decelerated linearly into place.
            */}
          <div
            className={`sidebar-mode-slider absolute top-[2px] bottom-[2px] w-[calc(50%-2px)] rounded-full ${isLight ? 'bg-white shadow-sm' : 'bg-[#1f1f1f] max-[960px]:bg-[#1c1c1c]'}`}
            style={{
              left: studioExperience === 'spark' ? '50%' : '2px',
              opacity: isCollapsed ? 0 : 1,
              transition: 'left 400ms cubic-bezier(0.25, 1, 0.5, 1), width 400ms cubic-bezier(0.25, 1, 0.5, 1)',
            }}
          />

          <div
            aria-hidden={isCollapsed}
            className={`relative z-10 flex h-full w-full items-center ${isCollapsed ? 'pointer-events-none' : ''}`}
            style={{
              opacity: isCollapsed ? 0 : 1,
              transform: isCollapsed ? 'scaleX(0.2)' : 'scaleX(1)',
              transformOrigin: 'left center',
              transition: `transform ${GEMINI_SIDEBAR_POSITION_MOTION}, opacity ${isCollapsed ? '100ms' : '150ms'} cubic-bezier(0, 0, 0, 1)`,
            }}
          >
            <button
              type="button"
              onClick={() => onStudioExperienceChange('chat')}
              aria-pressed={studioExperience === 'chat'}
              /* Mirrors the Spark tab: only the inactive tab carries a tooltip. Gemini's
               * active tab pairs `app-tab--active` with `mat-mdc-tooltip-disabled`.
               *
               * The shortcut belongs on BOTH tabs. Gemini's Chat tab is the active one, so
               * Material never built its describedby node and there was nothing to read —
               * but the bundle shows one computed string feeding both:
               *
               *   Aa  = shortcutEnabled ? ` (${mac ? "⇧⌘S" : "Ctrl+Shift+S"})` : ""
               *   Glb = () => "Switch to PLACEHOLDER_NAME"
               *                 .replace("PLACEHOLDER_NAME", mode === 0 ? sparkName : "Chat") + Aa
               *
               * The suffix is outside the ternary, so it is appended either way. */
              title={studioExperience === 'chat' ? undefined : 'Switch to Chat (Ctrl+Shift+S)'}
              tabIndex={isCollapsed ? -1 : 0}
              className={`flex-1 flex h-full items-center justify-center rounded-full text-[13px] font-normal transition-colors duration-150 select-none cursor-pointer ${
                studioExperience === 'chat'
                  ? (isLight ? 'text-[#1f1f1f]' : 'text-[#e3e3e3]')
                  : (isLight ? 'text-black/55 hover:text-[#1f1f1f]' : 'text-white/55 hover:text-[#e3e3e3]')
              }`}
            >
              Chat
            </button>
            <button
              type="button"
              onClick={() => {
                goToSparkHome();
                onStudioExperienceChange('spark');
              }}
              aria-pressed={studioExperience === 'spark'}
              /* Read off Gemini's own tab: `aria-describedby` resolves to
               * "Switch to Spark (Ctrl+Shift+S)", and the button carries
               * `gemtooltipposition="below"` — which is Willow's default, so no
               * data-tooltip-position override here.
               *
               * Only the INACTIVE tab has one. Gemini's Chat tab (active) carries
               * `mat-mdc-tooltip-disabled` alongside `app-tab--active`, so the tooltip
               * describes where you would go, never where you are. */
              title={studioExperience === 'spark' ? undefined : 'Switch to Spark (Ctrl+Shift+S)'}
              tabIndex={isCollapsed ? -1 : 0}
              /* `.app-tab:hover:not(.app-tab--active) { color: var(--gem-sys-color--on-surface) }`
               * resolves to #e3e3e3, and there is NO background hover layer on Gemini's
               * tabs at all — hover recolours the inactive tab's text and nothing else.
               * Confirmed under forcePseudoState: the active tab's background stayed
               * rgba(0,0,0,0) and its colour never moved off rgb(227,227,227). */
              className={`flex-1 flex h-full items-center justify-center rounded-full text-[13px] font-normal transition-colors duration-150 select-none cursor-pointer ${
                studioExperience === 'spark'
                  ? (isLight ? 'text-[#1f1f1f]' : 'text-[#e3e3e3]')
                  : (isLight ? 'text-black/55 hover:text-[#1f1f1f]' : 'text-white/55 hover:text-[#e3e3e3]')
              }`}
            >
              {/*
               * Gemini's `.agent-tab-content`, measured: a THREE-COLUMN GRID,
               * `1fr auto 1fr` with a 16px column gap, and the badge sitting in
               * the third column at `justify-self: start`.
               *
               * The point of the empty first column is that "Spark" lands dead
               * centre of the 136px tab — measured at x 194.8 in a tab spanning
               * 144–280, whose centre is 212.05 against the label's 212.02 — and
               * therefore does not shift when the badge is there. A centred flex
               * row with a gap, which is what this was, centres the label AND the
               * badge as one group, pushing "Spark" left of centre and out of
               * line with "Chat" in the other tab.
               *
               * Computed columns at that width are 34.75px / 34.5px / 34.75px,
               * which is `1fr auto 1fr` resolving against 136 − 2×16.
               */}
              <div className="grid h-full w-full grid-cols-[1fr_auto_1fr] items-center gap-x-4">
                <span className="col-start-2">Spark</span>
                {/*
                 * `beta` in the markup, BETA on screen — Gemini uppercases it in
                 * CSS. 7px/20px at weight 500 in Google Sans Code (loaded in
                 * index.html), and it inherits the tab's colour rather than
                 * carrying its own, so it dims with the tab instead of staying
                 * bright at 70% opacity as it used to.
                 */}
                <span className={`willow-beta-badge col-start-3 justify-self-start font-['Google_Sans_Code',monospace] text-[7px] font-medium uppercase leading-5 ${isLight ? 'text-black/55' : ''}`}>
                  beta
                </span>
              </div>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              if (studioExperience === 'chat') {
                goToSparkHome();
                onStudioExperienceChange('spark');
              } else {
                onStudioExperienceChange('chat');
              }
            }}
            aria-label={studioExperience === 'chat' ? 'Switch to Spark' : 'Switch to Chat'}
            aria-pressed={studioExperience === 'spark'}
            title={studioExperience === 'chat' ? 'Switch to Spark' : 'Switch to Chat'}
            /* Only reachable collapsed (opacity 0 + pointer-events-none when
             * expanded), so it is always a rail row — placed `right` like the
             * rest of the rail. See the expand button above for the evidence. */
            data-tooltip-position="right"
            tabIndex={isCollapsed ? 0 : -1}
            className={`absolute left-1 top-0 flex h-8 w-8 shrink-0 items-center justify-center rounded-full p-1 ${
              isLight ? 'text-[#1f1f1f] hover:bg-black/[0.06]' : 'text-[#e6e6e6] hover:bg-white/[0.08]'
            } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25 ${isCollapsed ? '' : 'pointer-events-none'}`}
            style={{
              opacity: isCollapsed ? 1 : 0,
              transform: isCollapsed ? 'scale(1)' : 'scale(0.72)',
              /*
               * Held composited for the life of the component, and not as a speculative
               * performance hint — it is load-bearing. This button's scale transition is
               * real and has to stay, so Chrome composites it while it runs and drops the
               * layer when it ends. `left: 10px` is 12.5 device px at this display's 1.25
               * ratio, so the composited raster and the repainted-on-grid version sit
               * apart: measured, the painted icon jumped -0.355 device px at its left edge
               * and -0.447 at its centroid on the frame the layer went away, with the
               * layout rect identical at [10, 56, 32] either side of it. That is a jump
               * after the motion has stopped, which is unfixable by any amount of timing
               * work. Keeping the layer alive makes the measured shift 0.000.
               *
               * It also happens to look better: composited layers drop LCD subpixel
               * antialiasing, so the icon loses the orange/blue fringing its edges pick up
               * when painted on the normal path. The peak edge gradient falls 33.5 -> 23.1,
               * which is grayscale antialiasing rather than blur.
               */
              willChange: 'transform',
              /*
               * Arriving, the fade runs the SAME duration and curve as the scale, and that
               * is deliberate. It used to be 100ms against the scale's 300ms, so the button
               * went fully solid while still at 92.5% size — and because the scale is
               * centred, its left edge still had 1.2px to travel, which it then spent
               * ~200ms doing. Measured frame by frame, the left edge runs 14.48 -> 10.00
               * with no step anywhere (largest single frame 0.91px, shrinking the whole
               * way, pinned at 10.00 from ~334ms out to 1993ms), and pixel-level the icon's
               * leftmost lit column stops changing at ~80ms and only softens after. So
               * nothing snapped mid-flight: it simply kept creeping after it looked
               * arrived. This is the only element on the rail that eases into position —
               * every other row jumps 6 -> 10 on the first frame and never scales — so it
               * was the only one that could be caught still moving.
               *
               * One duration and one curve means opacity and scale progress are equal at
               * every instant (both 0.73 at 100ms, 0.95 at 200ms), so the last pixel of
               * travel now happens while the button is still visibly resolving rather than
               * after it has settled.
               *
               * Leaving is untouched at 150ms: it goes invisible well before it finishes
               * shrinking, which is the point of the shorter fade in that direction.
               */
              transition: `transform ${GEMINI_SIDEBAR_POSITION_MOTION}, opacity ${isCollapsed ? GEMINI_SIDEBAR_POSITION_MOTION : '150ms cubic-bezier(0, 0, 0, 1)'}, background-color 150ms ease`,
            }}
          >
            {/*
              * LUMINOUS FIRST, and that is the whole point of this block.
              *
              * Gemini's collapsed rail is a `gem-icon-button` 32x32 at x=10 holding
              * a 20x20 `mat-icon` whose `::before` renders `toggle_off` in
              * **Luminous Symbols** — read straight off its markup:
              *
              *   <mat-icon class="lm-icon-m lumi-symbols mat-ligature-font"
              *             data-mat-icon-name="toggle_off" fonticon="toggle_off">
              *
              * Luminous draws that capsule UPRIGHT. Google Symbols draws the same
              * name lying on its side, so leading the stack with Google Symbols —
              * which this did, to dodge the missing `toggle_on` below — produced a
              * horizontal switch where Gemini has a vertical one. Same glyph name,
              * different picture, and it is the thing that looked wrong.
              *
              * ONE GLYPH FOR BOTH STATES, rotated. Willow's Luminous subset carries
              * `toggle_off` but not `toggle_on` (probed at 20px: 180px advance, i.e.
              * the ligature fails and the literal string paints). Rotating the
              * capsule a half turn moves the dot to the other end, which is what
              * `toggle_on` is, so the switch stays on Gemini's font in both states
              * instead of changing typeface halfway.
              */}
            <span
              className="luminous-symbols inline-flex h-5 w-5 items-center justify-center overflow-hidden text-[20px] leading-5 select-none"
              style={{
                fontFamily: "'Luminous Symbols', 'Google Symbols', 'Material Symbols Rounded', sans-serif",
                fontWeight: 320,
                fontVariationSettings: '"FILL" 0, "GRAD" 0, "ROND" 100, "opsz" 20, "wght" 320',
                // Snaps. Gemini's glyph swaps outright between states, so the
                // rotation must not be eased — an animated flip is Willow
                // inventing motion the original does not have.
                transform: studioExperience === 'spark' ? 'rotate(180deg)' : 'rotate(0deg)',
              }}
            >
              toggle_off
            </span>
          </button>
        </div>
      </div>

      {studioExperience === 'spark' ? (
        /*
         * `pt-0` in both states, deliberately. The collapsed-only 8px this used
         * to add pushed every Spark row down the moment the rail collapsed, so
         * the icons did not stay on the y they occupy expanded — which the Chat
         * rows, whose container pads the same either way, get right.
         */
        <div className={`min-h-0 flex-1 pb-4 pt-0${isDesktopApp() ? ' overflow-y-auto gemini-chat-scrollbar' : ''}`}>
          <SparkSidebarItem
            label="Tasks"
            symbol="edit_rectangle"
            isCollapsed={isCollapsed}
            active={
              isSparkWorkspaceOpen
              && (
                currentSparkLocation.page === 'home'
                || currentSparkLocation.page === 'all-tasks'
                // A task in a folder is highlighted in its folder's section instead.
                || (currentSparkLocation.page === 'task' && !sparkFolderState.taskProjects[currentSparkLocation.taskId])
              )
            }
            onClick={() => {
              onStudioExperienceChange('spark');
              onViewChange('home');
              // A task started from here works across the computer, not in a folder.
              if (isDesktopApp()) setSparkActiveProject(null);
              goToAllSparkTasks();
            }}
          />
          <div className="willow-rail-search">
            <SidebarSearchButton placement="rail" onClick={() => onSearchClick?.()} />
          </div>
          <SparkSidebarItem
            label="Pages"
            icon={
              <MaterialSymbol
                name="description"
                size={20}
                opticalSize={20}
                weight={currentSparkLocation.page === 'pages' && isSparkWorkspaceOpen ? 400 : 300}
                fill={isSparkWorkspaceOpen && currentSparkLocation.page === 'pages'}
              />
            }
            isCollapsed={isCollapsed}
            active={isSparkWorkspaceOpen && currentSparkLocation.page === 'pages'}
            onClick={() => {
              onStudioExperienceChange('spark');
              onViewChange('home');
              goToSparkPages();
            }}
          />
          {/* A folder on this computer for Spark to work in; desktop only. Its tasks list in its own section below. */}
          {isDesktopApp() && (
            <SparkSidebarItem
              label="Add folder"
              // Luminous has no folder-with-plus; Google Symbols' does, rounded to Luminous's corners.
              icon={<MaterialSymbol family="google-symbols" name="create_new_folder" size={20} weight={320} roundness={100} />}
              isCollapsed={isCollapsed}
              onClick={() => {
                void addSparkFolderFromPicker().then((folder) => {
                  if (!folder) return;
                  onStudioExperienceChange('spark');
                  onViewChange('home');
                  startSparkTaskInProject(folder.id);
                  goToSparkHome();
                });
              }}
            />
          )}

          {(experiments['old-skills-schedules'] || isDesktopApp()) && (
            <SparkSidebarHeading label="Customise" isCollapsed={isCollapsed} />
          )}

          {/* Retired into Customize; Labs' "Old Skills and Schedules" brings these three back. */}
          {experiments['old-skills-schedules'] && (
          <>
          <SparkSidebarItem
            label="Schedules"
            symbol="schedule"
            isCollapsed={isCollapsed}
            active={isSparkWorkspaceOpen && currentSparkLocation.page === 'schedules'}
            onClick={() => {
              onStudioExperienceChange('spark');
              onViewChange('home');
              goToSparkSchedules();
            }}
          />
          <SparkSidebarItem
            label="Skills"
            symbol="contract"
            isCollapsed={isCollapsed}
            active={isSparkWorkspaceOpen && currentSparkLocation.page === 'skills'}
            onClick={() => {
              onStudioExperienceChange('spark');
              onViewChange('home');
              goToSparkSkills();
            }}
          />
          <SparkSidebarItem
            label="Connected apps"
            symbol="extension"
            isCollapsed={isCollapsed}
            active={isSparkWorkspaceOpen && currentSparkLocation.page === 'apps'}
            onClick={() => {
              onStudioExperienceChange('spark');
              onViewChange('home');
              goToSparkApps();
            }}
          />
          </>
          )}
          {/* The desktop pet lives in the desktop app only. */}
          {isDesktopApp() && (
            <SparkSidebarItem
              label="Pets"
              icon={<PetPawIcon size={20} />}
              isCollapsed={isCollapsed}
              active={isSparkWorkspaceOpen && currentSparkLocation.page === 'pets'}
              onClick={() => {
                onStudioExperienceChange('spark');
                onViewChange('home');
                goToSparkPets();
              }}
            />
          )}

          {/*
            * Laid out as the Notebooks section (`NotebooksSection`): New bot first, then the bots themselves, pinned
            * first, then All bots once there is a bot to list, which opens the Bots tab.
            */}
          <SparkSidebarHeading
            label="Your Bots"
            isCollapsed={isCollapsed}
            isExpanded={isDotsSectionExpanded}
            onToggle={() => setDotsSectionExpanded((expanded) => !expanded)}
            controlsId="willow-spark-dots-section"
          />
          <div
            id="willow-spark-dots-section"
            className="grid min-h-0"
            style={{
              gridTemplateRows: isDotsSectionExpanded ? '1fr' : '0fr',
              transition: 'grid-template-rows 200ms cubic-bezier(0.2, 0, 0, 1)',
            }}
          >
            <div className="min-h-0 overflow-hidden">
              <SparkSidebarItem
                label="New bot"
                symbol="add_2"
                isCollapsed={isCollapsed}
                active={isSparkWorkspaceOpen && currentSparkLocation.page === 'dots' && openDotId == null && isDotOnboardingOpen}
                onClick={() => {
                  onStudioExperienceChange('spark');
                  onViewChange('home');
                  goToSparkDots();
                  openDotOnboarding();
                }}
              />
              {sidebarDots.map((dot) => (
                <SparkSidebarItem
                  key={dot.id}
                  label={sparkDotName(dot)}
                  icon={<SparkDotAvatar dotId={dot.id} className="spark-dots-avatar--sidebar" />}
                  isCollapsed={isCollapsed}
                  active={isSparkWorkspaceOpen && openDotId === dot.id}
                  onClick={() => {
                    onStudioExperienceChange('spark');
                    onViewChange('home');
                    // Straight from the sidebar, a bot opens expanded: the bots list collapsed, its profile docked.
                    sparkDotExpandRequest.set(dot.id);
                    goToSparkDot(dot.id);
                  }}
                  keepActionsVisible={Boolean(dot.pinned) || openDotMenuId === dot.id}
                  actions={
                    <SparkDotRowMenu
                      dot={dot}
                      isOpenDot={openDotId === dot.id}
                      onOpenChange={(open) => setOpenDotMenuId((current) => (open ? dot.id : current === dot.id ? null : current))}
                    />
                  }
                />
              ))}
              {sparkDotList.length > 0 && (
                <SparkSidebarItem
                  label="All bots"
                  symbol="more_horiz"
                  isCollapsed={isCollapsed}
                  active={isSparkWorkspaceOpen && currentSparkLocation.page === 'dots' && openDotId == null && !isDotOnboardingOpen}
                  onClick={() => {
                    onStudioExperienceChange('spark');
                    onViewChange('home');
                    goToSparkDots();
                  }}
                />
              )}
            </div>
          </div>

          {isDesktopApp() && (
            <SparkFolderSections
              isCollapsed={isCollapsed}
              isSparkWorkspaceOpen={isSparkWorkspaceOpen}
              onOpenSpark={() => {
                onStudioExperienceChange('spark');
                onViewChange('home');
              }}
            />
          )}
        </div>
      ) : (
        <>
      {/* Fixed top-level navigation: New chat, and the rail's search under it */}
      <div className="pt-0 space-y-0 shrink-0">
        <SidebarItem 
          symbol="gemini_chat" 
          label="New chat" 
          shortcut="Ctrl+Shift+O"
          isCollapsed={isCollapsed} 
          active={currentView === 'home' && studioMode === 'chat' && !isChatOngoing && !creationPage}
          onClick={startNewChat}
        />
        <div className="willow-rail-search">
          <SidebarSearchButton placement="rail" onClick={() => onSearchClick?.()} />
        </div>
      </div>

      {/*
        * Scrollable lower navigation. The soft lower edge is the `.bottom-gradient`
        * overlay below, NOT a mask here — Gemini fades the list with a sticky gradient
        * element and leaves the scroller itself unmasked. This carried both, so the last
        * row was dimmed twice: once by a mask fading it to 20% over the final 10px, and
        * again by the overlay.
        */}
      <div ref={railListRef} className="flex-1 relative min-h-0">
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="h-full overflow-y-auto pt-0 pb-0 gemini-chat-scrollbar"
        >
          <SidebarDestinations isCollapsed={isCollapsed}>
            {/* Gemini's Library comes first under its search: Luminous `features`, at /library. */}
            <SidebarItem
              flushRight
              symbol="features"
              label="Library"
              isCollapsed={isCollapsed}
              active={currentView === 'library'}
              onClick={() => onViewChange('library')}
            />
            {/* Gemini's Images and Videos, under its search: Luminous `image_create` and
                `movie`, each a new chat with the tool picked, at /images and /videos. */}
            {hasImageModels && (
              <SidebarItem
                flushRight
                symbol="image_create"
                label="Images"
                isCollapsed={isCollapsed}
                active={currentView === 'home' && studioMode === 'chat' && creationPage === 'images'}
                onClick={() => openCreationPage('images')}
              />
            )}
            {hasVideoModels && (
              <SidebarItem
                flushRight
                symbol="movie"
                label="Videos"
                isCollapsed={isCollapsed}
                active={currentView === 'home' && studioMode === 'chat' && creationPage === 'videos'}
                onClick={() => openCreationPage('videos')}
              />
            )}
            {/* Gemini's Scheduled: Luminous `schedule`, at /scheduled — the schedules Spark runs. */}
            <SidebarItem
              flushRight
              symbol="schedule"
              label="Scheduled"
              isCollapsed={isCollapsed}
              active={currentView === 'scheduled'}
              onClick={() => onViewChange('scheduled')}
            />
            {/* The desktop app reaches Code and Media from its rail, and only there. */}
            {!isDesktopApp() && (
              <>
                <SidebarItem 
                  flushRight
                  icon={Terminal} 
                  label="Code" 
                  isCollapsed={isCollapsed} 
                  active={currentView === 'home' && studioMode === 'develop'}
                  onClick={() => {
                    onViewChange('home');
                    onModeChange?.('develop');
                  }}
                />
                <SidebarItem 
                  flushRight
                  icon={MediaIcon} 
                  iconClassName="ml-[2px] max-[960px]:translate-x-[2px]"
                  label="Media" 
                  isCollapsed={isCollapsed} 
                  active={currentView === 'home' && studioMode === 'media'}
                  onClick={() => {
                    onViewChange('home');
                    onModeChange?.('media');
                  }}
                />
                {isAndroidApp() && ANDROID_AGENT_ROWS.map(({ id, label, Icon }) => (
                  <SidebarItem
                    key={id}
                    flushRight
                    icon={Icon}
                    label={label}
                    isCollapsed={isCollapsed}
                    onClick={() => {
                      // Closes the drawer on a phone, as every row does.
                      onViewChange(currentView);
                      openHarnessTab(id);
                    }}
                  />
                ))}
              </>
            )}
            {/*
              * Agents and Design are unfinished, so they ship hidden behind
              * Settings > Labs rather than sitting in the rail half-built. The
              * routes in App.tsx read the same flags — hiding the row alone
              * would still leave the URLs reachable.
              */}
            {experiments['agents-surface'] && (
              <SidebarItem
                flushRight
                icon={AgentIcon}
                label="Agents"
                isCollapsed={isCollapsed}
                active={currentView === 'agents'}
                onClick={() => onViewChange('agents')}
              />
            )}
            {experiments['design-surface'] && (
              <SidebarItem
                flushRight
                icon={Palette}
                label="Design"
                isCollapsed={isCollapsed}
                active={currentView === 'design'}
                onClick={() => onViewChange('design')}
              />
            )}
            {/*
              * A destination rather than a mode, but it belongs in this block so
              * that it keeps a rail icon when collapsed — every section below
              * folds away with the labels that explain it.
              *
              * Behind `projects-panel` because the page's search box and its
              * sort, visibility, status and creator filters are still inert.
              * App.tsx reads the same flag; hiding the row is not the gate.
              */}
            {experiments['projects-panel'] && (
              <SidebarItem
                flushRight
                icon={LayoutGrid}
                label="Projects"
                isCollapsed={isCollapsed}
                active={currentView === 'projects'}
                onClick={() => onViewChange('projects')}
              />
            )}
            <SidebarItem
              flushRight
              symbol="settings_alt"
              label="Customize"
              isCollapsed={isCollapsed}
              active={currentView === 'customize'}
              onClick={() => onViewChange('customize')}
            />
            {/* Gemini's own row sits under Labs: Luminous `gems`, to the Gem manager. */}
            <SidebarItem
              flushRight
              symbol="gems"
              label="Gems"
              isCollapsed={isCollapsed}
              active={currentView === 'gems'}
              onClick={() => onViewChange('gems')}
            />
            {experiments['waifu-tab'] && (
              <SidebarItem
                flushRight
                icon={Heart}
                label="Waifu"
                isCollapsed={isCollapsed}
                active={currentView === 'waifu'}
                onClick={() => onViewChange('waifu')}
              />
            )}
          </SidebarDestinations>

          {/*
            * Notebooks sits between Projects and Recents, which is where
            * Gemini puts it: its rail runs Notebooks (y=336) then Recents
            * (y=508) with a `.section-divider` between, and Willow's
            * Projects block occupies the space above both.
            *
            * The section owns its own expanded state and hydration — it is
            * the only consumer of the notebook registry in the sidebar, so
            * lifting either into this component would just be plumbing.
            */}
          {/*
            * Hidden outright on the rail, which is a DELIBERATE DEPARTURE
            * from Gemini — measured in its own collapsed rail, the notebook
            * rows are still there (`add_2` y=374, `notebook` 406 and 438,
            * `more_horiz` 470, all at x=16). Willow keeps the rail to the
            * modes alone; asked for by name, so do not "correct" it back
            * against the measurement.
            */}
          {!isCollapsed && (
          <NotebooksSection
            isCollapsed={isCollapsed}
            activeNotebookId={activeNotebookId}
            isAllNotebooksActive={currentView === 'notebooks'}
            isCreateNotebookActive={currentView === 'notebook-create'}
            onOpenNotebook={(notebookId) => onOpenNotebook?.(notebookId)}
            onCreateNotebook={() => onViewChange('notebook-create')}
            onOpenAllNotebooks={() => onViewChange('notebooks')}
          />
          )}

          {/*
            * Gated on `isChatListHydrated`, NOT on `!isInitializingLocalFS`.
            * The list comes out of localStorage in one synchronous pass and
            * the titles are the filenames, so it is ready at the same moment
            * the nav rows above it are; the init flag additionally waits on
            * folder permission, a per-file disk reconcile, and a projects
            * scan. See the field's note in `LocalFSContext.tsx`.
            *
            * `sortedChats.length > 0` covers the HEADER too, deliberately.
            * This used to read `(!isLocalFolderAuthorized || localChats.length > 0)`,
            * which rendered a bare "Recents" heading with nothing beneath it
            * during the window where the folder is connected but permission
            * has not been re-granted — the body below is gated on the same
            * count, so that branch could only ever produce a label over empty
            * space. A section heading is a promise that there is a section; it
            * now appears only once there is one.
            *
            * The **filtered** count, not `localChats.length`: a workspace whose
            * every chat is filed into a notebook has chats but no recents, and
            * the unfiltered count would put the heading back over nothing.
            * But not `listedChats`: the heading carries the status filter's
            * funnel, so it stays over a filter with no matches, as Gemini's does.
            */}
          {((isChatListHydrated && isLocalFolderConnected) || taskRows.size > 0) && sortedChats.length > 0 && (
            <>
              <SectionHeader
                title={chatStatusFilterLabel(statusFilter)}
                actions={<ChatStatusFilterButton />}
                isCollapsed={isCollapsed}
                isExpanded={recentsExpanded}
                onToggle={() => {
                  setRecentsExpanded((expanded) => {
                    if (expanded) {
                      if (shouldRenderMenu) triggerCloseMenu();
                    } else {
                      // Re-opening the section is a fresh start, so don't
                      // re-mount however many rows were grown before it was
                      // collapsed.
                      setRecentsLimit(RECENTS_INITIAL_COUNT);
                    }
                    return !expanded;
                  });
                }}
                controlsId="willow-recents-section"
              />
              <div
                id="willow-recents-section"
                className="grid min-h-0"
                aria-hidden={isCollapsed || !recentsExpanded}
                style={{
                  gridTemplateRows: !isCollapsed && recentsExpanded ? '1fr' : '0fr',
                  transition: railToggling ? 'none' : 'grid-template-rows 200ms cubic-bezier(0.2, 0, 0, 1)',
                }}
              >
                <div className="min-h-0 overflow-hidden space-y-0">
                {!isCollapsed && recentsExpanded && sortedChats.length > 0 ? (
                  <>
                    {windowedChats.map((chat) => {
                      const isTemp = isTempChatId(chat);
                      if (isTemp && activeChatId === chat) {
                        return <SidebarSkeleton key={chat} isCollapsed={isCollapsed} />;
                      }
                      return (
                        <RecentChatRow
                          key={chat}
                          chatId={chat}
                          displayName={taskRows.get(chat)?.title ?? (isTemp ? 'Untitled' : chatDisplayName(chat))}
                          isCollapsed={isCollapsed}
                          isActive={taskRows.has(chat) ? pathname === chat : currentView === 'home' && studioMode === 'chat' && activeChatId === chat}
                          isPinned={pinnedChatSet.has(chat) || !!taskRows.get(chat)?.pinned}
                          status={chatStatuses.get(chat) ?? null}
                          startedInCode={codeChats[chat] === true}
                          isMenuOpen={menuActiveChat === chat}
                          onSelect={handleSelectChat}
                          onMenuClick={handleMenuClickStable}
                        />
                      );
                    })}
                    {/* Gemini shows a small indeterminate spinner under the
                        list while the next chunk arrives. Ours is gated on a
                        transition, because appending rows is synchronous —
                        a plain flag would mount and unmount inside one frame
                        and never actually be seen. */}
                    {isGrowingRecents && hasMoreRecents && (
                      <div className="flex items-center justify-center py-2.5" aria-hidden="true">
                        <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/15 border-t-white/55" />
                      </div>
                    )}
                  </>
                ) : null}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Fancy top glow overlay matching sidebar background under Search tab */}
        <div
          className="absolute top-0 left-0 right-0 h-3 pointer-events-none z-10 transition-opacity duration-200"
          style={{ opacity: isScrolled ? 1 : 0 }}
        >
          <div
            className="absolute inset-0 transition-opacity duration-300 ease-out"
            style={{ background: expandedGlowGradient, opacity: isCollapsed ? 0 : 1 }}
          />
          <div
            className="absolute inset-0 transition-opacity duration-300 ease-out"
            style={{ background: collapsedGlowGradient, opacity: isCollapsed ? 1 : 0 }}
          />
        </div>

        {/*
          * Gemini's `.bottom-gradient`, from its authored rule:
          *
          *   .bottom-gradient-container { position: sticky; height: 0; opacity: 0;
          *     pointer-events: none; z-index: 1; transition: opacity .15s linear }
          *   .bottom-gradient-container.visible { opacity: 1 }
          *   .bottom-gradient { height: var(--bottom-gradient-height, 16px); bottom: 0;
          *     background: linear-gradient(to top, var(--bottom-gradient-color), transparent) }
          *
          * `--bottom-gradient-color` is `--lumi-sys-color--surface-bright` on the
          * sidenav, which resolves to #1f1f1f — the sidebar's own background, so the
          * fade reads as the list dissolving into the panel rather than as a scrim.
          *
          * 16px and 150ms linear, both measured. This was 56px on a 200ms default ease,
          * which is why the fade looked like a much heavier wash than Gemini's.
          */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-0 right-0 z-10 h-4"
          style={{
            opacity: isAtScrollEnd ? 0 : 1,
            transition: 'opacity 150ms linear',
            background: isLight
              ? `linear-gradient(to top, ${isCollapsed ? 'var(--studio-surface)' : '#ffffff'}, transparent)`
              : `linear-gradient(to top, ${isCollapsed ? 'var(--studio-surface)' : '#1f1f1f'}, transparent)`,
          }}
        />
      </div>
        </>
      )}

      {/*
        * Gemini's `sidenav-mavatar-footer`, measured rather than composed.
        *
        *   .mavatar-footer-row { display:flex; align-items:center;
        *     justify-content:space-between; user-select:none; padding-block:4px }
        *   .mavatar-footer-row.collapsed { flex-direction:column-reverse;
        *     align-items:flex-start; justify-content:flex-start; gap:4px }
        *   .mavatar-footer-row.collapsed .mavatar-user-name { display:none }
        *
        * So: expanded is 48px (40px content + 4px block padding), collapsed is 92px
        * with the gear ABOVE the avatar — `column-reverse` reverses the DOM order, and
        * `.mavatar-footer-right { align-self: flex-end }` is what keeps the gear on the
        * right edge of the 52px rail. Both heights measured on the live app (expanded
        * host 276x48; collapsed clone at 52px rail => 92, gear at y=8, avatar at y=48).
        *
        * IMPORTANT — this row does NOT animate. Probe 20 walked all 883 nodes under
        * `sidenav-mavatar-footer` / `mat-action-list.desktop-controls` and found zero
        * with a non-zero transition-duration, zero with a CSS animation, and zero with
        * an Angular `ng-trigger-*` attribute. The layout swaps instantly and only the
        * rail's own 300ms width carries the motion. Our previous version animated
        * `right`, `top` and `max-width` on this subtree, which is precisely the
        * "behaves weirdly different while collapsing and expanding" that was reported.
        */}
      <div
        className="relative mt-auto flex shrink-0 select-none px-1.5 py-1 max-[960px]:!h-[64px] max-[960px]:pl-[17px] max-[960px]:pr-[15px] max-[960px]:pt-2 max-[960px]:pb-4"
        style={{
          height: isCollapsed ? '92px' : '48px',
          flexDirection: isCollapsed ? 'column-reverse' : 'row',
          alignItems: isCollapsed ? 'flex-start' : 'center',
          justifyContent: isCollapsed ? 'flex-start' : 'space-between',
          gap: isCollapsed ? '4px' : '0px',
        }}
      >
        <div className="flex h-10 min-w-0 items-center">
          {/*
           * Three states, not two. `loading` is true until Firebase has both
           * restored the session AND fetched the Firestore profile, so without
           * this branch the footer rendered "Sign In", then an email-initial
           * disc, then the real photo and name — the identity visibly changing
           * twice on every refresh.
           *
           * The placeholder is EMPTY ON PURPOSE — no shimmer, no grey discs.
           * The rest of the sidebar fills in element by element against the bare
           * surface, and a pulsing account row would be the one thing on the
           * rail drawing attention to itself while everything else quietly
           * arrives. It still reserves the exact 40px row height, so the real
           * avatar and name land without shifting anything.
           */}
          {isAuthLoading ? (
            <div className="flex h-10 min-w-0 items-center pl-[5px] pr-1.5" aria-hidden="true" />
          ) : user ? (
            <div className="relative flex h-10 min-w-0 items-center">
              <UserMenu
                isOpen={isUserMenuOpen}
                isCollapsed={isCollapsed}
                onClose={() => setIsUserMenuOpen(false)}
                onSettingsClick={onSettingsClick}
                backgroundType={backgroundType}
              />
              {/*
               * `.mavatar-footer-left { padding-inline: 5px 6px; gap: 8px }` — and it
               * is an <a>, with NO state layer. Probe 17 forced :hover on it and
               * re-read all seven descendants: not one changed background, ::before or
               * opacity. Gemini's account row simply does not highlight, so ours
               * doesn't either. (The gear does — see below.)
               */}
              <button
                type="button"
                aria-label="Open account menu"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={handleUserMenuToggle}
                className="group/profile relative flex h-10 min-w-0 items-center gap-2 pl-[5px] pr-1.5 text-left max-[960px]:h-10 max-[960px]:gap-2"
              >
                {userProfile?.photoURL ? (
                  <ProfilePhoto
                    src={userProfile.photoURL}
                    alt=""
                    className={`willow-profile-reveal h-[30px] w-[30px] max-[960px]:!h-[28px] max-[960px]:!w-[28px] transition-transform active:scale-90 ${isUserMenuOpen ? 'scale-105' : ''}`}
                  />
                ) : (
                  <span className={`willow-profile-reveal flex h-[30px] w-[30px] max-[960px]:!h-[28px] max-[960px]:!w-[28px] shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#1e3a29] via-[#4a7c59] to-[#8fb896] text-[12px] font-medium text-white transition-transform active:scale-90 ${isUserMenuOpen ? 'scale-105' : ''}`}>
                    {userProfile?.displayName?.charAt(0).toUpperCase() || user?.email?.charAt(0).toUpperCase() || '?'}
                  </span>
                )}
                {/*
                 * `display: none` when collapsed, not a width/opacity fade — measured
                 * as such, and it is why the collapsed rail reflows in one step.
                 * 15px/400/20px `--lumi-sys-color--on-surface`, measured at 66.31x20.
                 *
                 * DELIBERATELY NOT COPIED: Gemini nests this name in a
                 * `.mavatar-user-info` column (66.31x37) with a second line under it,
                 * `.mavatar-tier-label` — "Pro", 20.39x17, 13px/400/17px,
                 * rgba(255,255,255,0.55), at relY 25.5 sharing the name's left edge.
                 * That is a SUBSCRIPTION tier, and Willow has none: `UserProfile`
                 * carries no such field, and `features/chat/src/chat-model.ts` already
                 * drops tiers on purpose because Willow runs on the user's own API keys.
                 * Rendering "Pro" here would invent a subscription rather than extract
                 * a style, so the slot stays empty.
                 *
                 * The geometry is unaffected, which is why this is safe: the column's
                 * combined centre sits at y=24 and so does this single line (Gemini's
                 * name centres at 15.5 only because it is the top line of two). Avatar
                 * and name left edges match Gemini exactly at x=11 and x=49. If a tier
                 * ever exists, the numbers above are the measurement to build it from.
                 */}
                {!isCollapsed && (
                  <span className={`willow-profile-reveal min-w-0 max-w-[180px] overflow-hidden truncate text-left text-[15px] font-normal leading-5 text-[#e6e6e6] max-[960px]:text-[#e0e0e0] max-[960px]:!text-[17px] max-[960px]:!leading-6 ${isLight ? '!text-[#1f1f1f]' : ''}`}>
                    {userProfile?.displayName || user?.email || 'Account'}
                  </span>
                )}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onSignInClick ? onSignInClick : () => navigate('/login')}
              className={`flex h-10 min-w-0 items-center gap-2 pl-[5px] pr-1.5 text-left max-[960px]:h-10 max-[960px]:gap-2 ${isLight ? 'text-black/80' : 'text-white/80'}`}
              title="Sign In"
            >
              <span className={`flex h-[30px] w-[30px] max-[960px]:!h-[28px] max-[960px]:!w-[28px] shrink-0 items-center justify-center rounded-full border ${isLight ? 'border-black/10' : 'border-white/10'}`}><LogIn size={18} /></span>
              {!isCollapsed && (
                <span className="min-w-0 max-w-[180px] overflow-hidden truncate text-[15px] font-normal leading-5 max-[960px]:!text-[17px] max-[960px]:!leading-6">
                  Sign In
                </span>
              )}
            </button>
          )}
        </div>

        {/*
         * `.mavatar-footer-right { margin: 4px; align-self: flex-end; gap: 12px }`.
         * `align-self: flex-end` is doing the work in both states: expanded it is a
         * no-op on the cross axis, collapsed (column-reverse) it pins the gear to the
         * rail's right edge. Measured collapsed: 32x32 at (16,8) in a 52px rail.
         */}
        <div className="m-1 max-[960px]:m-0 flex shrink-0 items-center gap-3 self-end max-[960px]:self-center">
          <button
            type="button"
            aria-label="Settings"
            title="Settings"
            /*
             * `.mavatar-settings-button { height: 32px; width: 32px; color:
             * var(--lumi-sys-color--on-surface) }` — a 32px host. Inside it Material
             * renders a 36px <button> (`--mat-icon-button-state-layer-size: 36px`,
             * padding 6px) whose state layer is NOT on the button: probe 17 found it
             * on the `.mat-mdc-button-persistent-ripple::before` child, at
             * `rgb(196,199,197)` / opacity 0 -> 0.08 on hover, radius 9999px, inset 0.
             * That is why the earlier probe of the button itself read "no hover".
             * Reproduced here as an inset-0 ::before-equivalent span so the 36px layer
             * overflows the 32px host exactly as Gemini's does.
             *
             * Pane placement measured on this same button: "top: 777.6px; left: 278px;
             * transform: translateX(8px)" against an anchor at (246, 777.6, 32) —
             * left == anchor.right and top == anchor.top, i.e. right, not below.
             */
            data-tooltip-position="right"
            ref={settingsButtonRef}
            onClick={handleSettingsToggle}
            className={`group/settings relative flex h-8 w-8 items-center justify-center ${isLight ? 'text-[#1f1f1f]' : 'text-[#e6e6e6] max-[960px]:text-[#e0e0e0]'}`}
          >
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute -inset-0.5 rounded-full ${isLight ? 'bg-black' : 'bg-[rgb(196,199,197)]'} transition-opacity duration-150 group-hover/settings:opacity-[0.08] ${
                isSettingsMenuOpen ? 'opacity-[0.08]' : 'opacity-0'
              }`}
            />
            <SidebarGlyph name="settings" className="relative h-5 w-5 text-[20px] leading-5" />
          </button>
        </div>

        {isCollapsed && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expand sidebar"
            className="absolute inset-y-0 right-0 w-1 cursor-pointer transition-colors hover:bg-white/5 group/tab"
          >
            <div className={`absolute right-0 top-1/2 -translate-y-1/2 rounded-l-md border ${isLight ? 'border-black/10 bg-white' : 'border-white/10 bg-[#1f1f1f]'} p-1 opacity-0 transition-opacity group-hover/tab:opacity-100`}>
              <PanelLeft size={14} className={isLight ? 'text-black' : 'text-white'} />
            </div>
          </button>
        )}
      </div>

      <GeminiSettingsMenu
        isOpen={isSettingsMenuOpen}
        isCollapsed={isCollapsed}
        onClose={() => setIsSettingsMenuOpen(false)}
        onSettingsClick={onSettingsClick}
        triggerRef={settingsButtonRef}
      />

      {shouldRenderMenu && menuActiveChat && menuPosition && (
        /*
         * Measured Gemini pane: 179.26x196 at the trigger's bottom-left with ZERO
         * gap, bg rgb(31,31,31), radius 20px, padding 8px, shadow
         * `rgba(0,0,0,0.28) 0 0 20px 0`, no border, min-width 150, max-width 280.
         *
         * The 179.26 is content-derived, NOT authored: the widest row is "Share
         * conversation" at labelDx 40 + labelW 115.26 + 8 right padding = 163.26,
         * plus 2x8 panel padding. So this shrink-wraps between the measured
         * min/max rather than pinning a width.
         *
         * transform-origin measured `0px 0px` opening down and `0px 196px`
         * opening up — i.e. the corner nearest the trigger.
         */
        <div
          className={`fixed z-[9999] box-border min-w-[150px] max-w-[280px] rounded-[20px] ${
            isLight
              ? 'bg-[#ffffff] text-[#1f1f1f] shadow-[0_0_20px_rgba(0,0,0,0.04)] border border-black/5'
              : 'bg-[#1f1f1f] text-[#e6e6e6] shadow-[0_0_20px_rgba(0,0,0,0.28)]'
          } p-2 ${
            menuPosition.isAbove ? 'origin-bottom-left' : 'origin-top-left'
          } ${isMenuClosing ? 'willow-mat-menu-exit' : 'willow-mat-menu-enter'}`}
          style={{
            ...(menuPosition.top !== undefined ? { top: `${menuPosition.top}px` } : {}),
            ...(menuPosition.bottom !== undefined ? { bottom: `${menuPosition.bottom}px` } : {}),
            left: `${menuPosition.left}px`,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div>
            {!taskRows.has(menuActiveChat) && <button
              onClick={(e) => {
                e.stopPropagation();
                triggerCloseMenu();
                alert("Sharing conversation link: " + window.location.origin + "/chat/" + menuActiveChat);
              }}
              className={`${GEMINI_MENU_ITEM_CLASS} ${isLight ? '!text-[#1f1f1f] hover:!bg-[rgba(0,0,0,0.06)]' : ''}`}
            >
              <MaterialSymbol name="share_2" family="luminous" size={20} weight={320} roundness={100} opticalSize={20} className="!w-6 shrink-0" />
              <span className={`${GEMINI_MENU_LABEL_CLASS} ${isLight ? '!text-[#1f1f1f]' : ''}`}>Share conversation</span>
            </button>}
            <button
              onClick={(e) => {
                e.stopPropagation();
                togglePinChat(menuActiveChat);
                triggerCloseMenu();
              }}
              className={`${GEMINI_MENU_ITEM_CLASS} ${isLight ? '!text-[#1f1f1f] hover:!bg-[rgba(0,0,0,0.06)]' : ''}`}
            >
              {/* Measured `data-mat-icon-name`: `push_pin` when the chat is
                  unpinned, `unpin` when it is pinned. The label flips with it. */}
              <MaterialSymbol
                name={(taskRows.get(menuActiveChat)?.pinned ?? pinnedChatSet.has(menuActiveChat)) ? 'unpin' : 'push_pin'}
                family="luminous"
                size={20}
                weight={320}
                roundness={100}
                opticalSize={20}
                className="!w-6 shrink-0"
              />
              <span className={`${GEMINI_MENU_LABEL_CLASS} ${isLight ? '!text-[#1f1f1f]' : ''}`}>{(taskRows.get(menuActiveChat)?.pinned ?? pinnedChatSet.has(menuActiveChat)) ? 'Unpin' : 'Pin'}</span>
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                openRenameDialog(menuActiveChat);
                triggerCloseMenu();
              }}
              className={`${GEMINI_MENU_ITEM_CLASS} ${isLight ? '!text-[#1f1f1f] hover:!bg-[rgba(0,0,0,0.06)]' : ''}`}
            >
              <MaterialSymbol name="edit" family="luminous" size={20} weight={320} roundness={100} opticalSize={20} className="!w-6 shrink-0" />
              <span className={`${GEMINI_MENU_LABEL_CLASS} ${isLight ? '!text-[#1f1f1f]' : ''}`}>Rename</span>
            </button>
            {!taskRows.has(menuActiveChat) && <button
              onClick={(e) => {
                e.stopPropagation();
                const chatToFile = menuActiveChat;
                triggerCloseMenu();
                // Through the bus, like the conversation menu's twin, so the picker
                // is mounted once below rather than once per surface.
                emitChatActionIntent({ action: 'notebook', chatId: chatToFile });
              }}
              className={`${GEMINI_MENU_ITEM_CLASS} ${isLight ? '!text-[#1f1f1f] hover:!bg-[rgba(0,0,0,0.06)]' : ''}`}
            >
              <MaterialSymbol name="notebook" family="luminous" size={20} weight={320} roundness={100} opticalSize={20} className="!w-6 shrink-0" />
              <span className={`${GEMINI_MENU_LABEL_CLASS} ${isLight ? '!text-[#1f1f1f]' : ''}`}>Add to notebook</span>
            </button>}
            <button
              onClick={(e) => {
                e.stopPropagation();
                const chatToDelete = menuActiveChat;
                triggerCloseMenu();
                handleDeleteChat(chatToDelete);
              }}
              className={`${GEMINI_MENU_ITEM_CLASS} ${isLight ? '!text-[#1f1f1f] hover:!bg-[rgba(0,0,0,0.06)]' : ''}`}
            >
              <MaterialSymbol name="delete" family="luminous" size={20} weight={320} roundness={100} opticalSize={20} className="!w-6 shrink-0" />
              <span className={`${GEMINI_MENU_LABEL_CLASS} ${isLight ? '!text-[#1f1f1f]' : ''}`}>Delete</span>
            </button>
          </div>
        </div>
      )}

      {/*
        * "Rename this chat", measured at 512 wide / 213 tall.
        *
        * The 24px gap above the field is Gemini's own: its inner `.dialog-content`
        * carries `padding: 24px 0 0` INSIDE the already-16px-padded dialog content
        * block, which is why the field sits at dy 89 rather than 65.
        *
        * The Rename pill is disabled at open (measured
        * `color(srgb 0.901961 ... / 0.12)` on a fresh dialog) and enables once the
        * value differs from the current name. An emptied field keeps it disabled.
        */}
      {shouldRenderRename && (
        <GeminiDialog
          headingAs="h2"
          title="Rename this chat"
          width={512}
          closing={isRenameClosing}
          onDismiss={triggerCloseRename}
          actions={
            <>
              <GeminiDialogPill onClick={triggerCloseRename}>Cancel</GeminiDialogPill>
              <GeminiDialogPill
                disabled={isRenameUnchanged}
                onClick={commitRename}
              >
                Rename
              </GeminiDialogPill>
            </>
          }
        >
          <div style={{ paddingTop: 24 }}>
            <GeminiOutlinedField
              value={editValue}
              onChange={setEditValue}
              ariaLabel="Chat name"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isRenameUnchanged) commitRename();
              }}
            />
          </div>
        </GeminiDialog>
      )}

      {/*
        * "Delete chat?", measured at 600 wide. Same chrome as Rename — the only
        * structural difference is that the title is an H1 and the body has no
        * inner top padding, so the paragraph starts at dy 65 flush under the
        * content block's own 16px.
        *
        * Both pills are `rgb(23, 23, 23)` and both are ENABLED: Gemini does not
        * tint the destructive action red, and Delete is not gated behind anything.
        *
        * Gemini's body reads "...from your Gemini Apps Activity, plus any content
        * you created." with a "Learn more" link to
        * support.google.com/gemini?p=deleted_chats. Willow deletes one local chat
        * file and has no activity store and no support page, so the sentence names
        * what is actually deleted and the link is dropped rather than pointed at
        * Google's docs. Length is kept so the paragraph still wraps to the
        * measured two lines at 540px; the dialog height is content-derived, not
        * authored, so it settles ~20px shorter without the link line.
        */}
      {shouldRenderDelete && (
        <GeminiDialog
          headingAs="h1"
          title="Delete chat?"
          width={600}
          closing={isDeleteClosing}
          onDismiss={triggerCloseDelete}
          actions={
            <>
              <GeminiDialogPill onClick={triggerCloseDelete}>Cancel</GeminiDialogPill>
              <GeminiDialogPill onClick={() => { void confirmDeleteChat(); }}>Delete</GeminiDialogPill>
            </>
          }
        >
          <p>
            This will delete the prompts, responses, and attachments in this chat from this
            device, plus any content you created in it.
          </p>
        </GeminiDialog>
      )}

      {/*
       * The notebook picker, for "Add to notebook" from either menu.
       *
       * It derives the chat's current notebook itself, so a chat that is already in
       * one opens the "Move Chat" variant off the same row — and the sidebar does not
       * have to have read the notebook registry, which while collapsed it has not.
       */}
      {notebookPickerChatId && (
        <MoveChatDialog chatId={notebookPickerChatId} onClose={() => setNotebookPickerChatId(null)} />
      )}
    </aside>
  );
};
