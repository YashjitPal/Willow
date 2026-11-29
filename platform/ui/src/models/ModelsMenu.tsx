/**
 * The model picker.
 *
 * Lists every configured model across all providers, deduped by `modelId`, and
 * exposes a submenu of thinking-effort levels per model. Self-contained: props
 * in, no shared closure with the composer.
 *
 * Rendered in several places with different chrome — the caller passes
 * `geminiStyle` to flip the anchoring and default side.
 *
 * Lives here, not in Chat, because Chat and Code both render it: Code used to
 * import it *through* `@willow/chat/composer/Composer`, which made a shared
 * picker look like Code depending on Chat. It takes props and holds no chat
 * state, so `platform/ui` is where it belongs; both features now import it
 * sideways from here and neither owns it.
 *
 * The close animation is CSS (`animate-dropdown*`, declared app-wide in
 * apps/studio/index.html), so `handleClose` waits 150ms before calling
 * `onClose` — unmounting immediately would cut the animation off.
 */

import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Search, Settings } from "lucide-react";
import { MaterialSymbol } from '@willow/ui/MaterialSymbol';
import { collectSavedModelsInCatalogOrder, isChatCapableModel } from '@willow/core/model-catalog';
import { useThemeMode } from '@willow/core/theme-mode';
import {
  chooseMenuSide,
  chooseSubmenuSide,
  getViewportConstrainedOffset,
  type MenuSide,
  type SubmenuSide,
} from '@willow/ui/models/menu-position';
import {
  getModelGroupKey,
  getThinkingEffortLabel,
  isGpt62Astra,
  ModelEffortRecord,
  modelSupportsNoThinking,
  sortModelEfforts,
} from '@willow/ai/models/efforts';

/**
 * The voice roster this picker can display.
 *
 * Declared structurally rather than imported: the picker lives in
 * `platform/ui`, which must never import from `features/`, and Chat's
 * `VoiceModelListing` (features/chat/src/voice-settings/voice-providers.ts) is
 * assignable to it field-for-field. Chat passes its own listings straight in;
 * this is the seam, and it is the reason the picker could move down here at all.
 */
export type ModelsMenuVoiceListing = {
  id: string;
  name: string;
  providerId: string;
  providerLabel: string;
  maxLevels?: number;
  hasNone?: boolean;
  noneLabel?: string;
  thinkingLevel?: number;
  reasoningEfforts?: Array<{ level: number; label: string }>;
};

type PickerModel = ModelEffortRecord;

/**
 * One row of Gemini's ≤960px `gem-menu`: 8px padding and 8px gaps around a 24px leading
 * slot, the label column and a 24px trailing slot. A 17px/24px label over a 13px/17px
 * sublabel makes the row 57px; a label alone, 40px.
 */
function GeminiMobileMenuRow({
  leading,
  label,
  sublabel,
  trailing,
  isLight,
  ...button
}: {
  leading?: React.ReactNode;
  label: React.ReactNode;
  sublabel?: React.ReactNode;
  trailing?: React.ReactNode;
  isLight: boolean;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...button}
      className={`flex w-full min-h-[36px] items-center gap-2 rounded-xl p-2 text-left transition-colors focus-visible:outline-none font-['Google_Sans_Flex','Google_Sans','Helvetica_Neue',sans-serif] ${
        isLight
          ? 'text-[#1f1f1f] hover:bg-black/[0.06] focus-visible:bg-black/[0.06]'
          : 'text-[#e0e0e0] hover:bg-[#333537] focus-visible:bg-[#333537]'
      }`}
    >
      <span className="flex h-6 w-6 shrink-0 items-center justify-center">{leading}</span>
      <span className="min-w-0 flex-1 overflow-hidden">
        <span className="block truncate text-[17px] leading-6">{label}</span>
        {sublabel !== undefined && (
          <span className={`block truncate text-[13px] leading-[17px] ${isLight ? 'text-[rgba(0,0,0,0.55)]' : 'text-white/55'}`}>
            {sublabel}
          </span>
        )}
      </span>
      <span className="flex h-6 w-6 shrink-0 items-center justify-center">{trailing}</span>
    </button>
  );
}

export const ModelsMenu: React.FC<{
  onClose: () => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  modelConfig: any;
  selectedId: string;
  onSelect: (id: string) => void;
  onAuthRequired?: () => void;
  geminiStyle?: boolean;
  /**
   * The live models to list instead of the text roster, set only while a voice
   * session is up. Passed in rather than read from the registry here so the two
   * outside importers (CodeHome, WorkbenchSidebar), which know nothing about
   * voice mode, keep their current behaviour by simply not passing it.
   */
  voiceModels?: ModelsMenuVoiceListing[];
  /**
   * Extra rows appended to the thinking-effort submenu.
   *
   * Opt-in and empty by default, so every existing caller renders exactly what
   * it did before. It exists for the Code tab's Agent tool, whose harness adds an
   * effort — Ultra — that is not one of Willow's numeric levels and must not
   * appear anywhere else: upstream Codex treats it as a product-level selection
   * that turns on proactive sub-agent delegation rather than a value any
   * provider accepts, so it is meaningless on the surfaces that do not run that
   * harness.
   *
   * These rows carry their own selected state and their own callback rather
   * than going through `onSelect`, because they are not saved-model ids and
   * writing one into `selectedId` would leave the other tabs unable to resolve
   * the selection.
   */
  extraEfforts?: {
    id: string;
    label: string;
    /** Small trailing tag, e.g. "Sub-agents". */
    badge?: string;
    selected: boolean;
    onSelect: () => void;
  }[];
  align?: 'left' | 'right';
  /**
   * Gemini's ≤960px menu, which the chat header's picker opens: 17px labels in 57px
   * rows, 24px icons, and a panel as wide as its widest row. Gemini draws it identically
   * at 390 and 800px, so it is one variant rather than a breakpoint. Needs `geminiStyle`.
   */
  mobile?: boolean;
}> = ({ onClose, triggerRef, modelConfig, selectedId, onSelect, onAuthRequired, geminiStyle = false, align = 'right', mobile = false, voiceModels, extraEfforts }) => {
  const { isLight } = useThemeMode();
  const isVoiceRoster = !!voiceModels && voiceModels.length > 0;

  const providerLabels = {
    gemini: 'Google',
    openai: 'OpenAI',
    anthropic: 'Anthropic',
    moonshot: 'Moonshot AI',
    spacexai: 'SpaceXAI',
    zhipuai: 'Zhipu AI',
  } as const;
  const savedModels = collectSavedModelsInCatalogOrder(modelConfig).map((model) => ({
    ...model,
    provider: providerLabels[model.providerId],
  }));

  /**
   * The live roster as picker rows.
   *
   * `id` is the live model id itself, not a saved-model key, because that is
   * what the caller stores and what goes on the wire — a live model need not be
   * saved in Settings → Models at all. The saved entry is consulted only for its
   * display name, so a model the user has named keeps that name here. It scans
   * the unfiltered saved list on purpose: the text filter drops anything
   * containing "voice", which is exactly the roster being matched.
   */
  const voiceRows = (voiceModels || []).map((m) => {
    const saved = savedModels.find((s: any) => s.modelId === m.id);
    return {
      id: m.id,
      modelId: m.id,
      name: saved?.name || m.name,
      provider: m.providerLabel,
      providerId: m.providerId || saved?.providerId,
      maxLevels: m.maxLevels ?? (saved as any)?.maxLevels,
      hasNone: m.hasNone ?? (saved as any)?.hasNone,
      noneLabel: m.noneLabel ?? (saved as any)?.noneLabel,
      thinkingLevel: m.thinkingLevel ?? (saved as any)?.thinkingLevel,
      reasoningEfforts: m.reasoningEfforts ?? (saved as any)?.reasoningEfforts,
    };
  });

  const rawModels = isVoiceRoster
    ? voiceRows
    : savedModels.filter(isChatCapableModel).filter((v, i, a) => a.findIndex(t => (t.modelId === v.modelId)) === i);

  const [isEffortHovered, setIsEffortHovered] = useState(false);
  const [isEffortPositionReady, setIsEffortPositionReady] = useState(false);
  const effortMenuWrapperRef = useRef<HTMLDivElement>(null);
  const effortMenuRef = useRef<HTMLDivElement>(null);
  const [effortOffset, setEffortOffset] = useState(0);
  const [effortSide, setEffortSide] = useState<SubmenuSide>('right');

  const seenModelKeys = new Set<string>();
  const ALL_MODELS = rawModels.filter((m: any) => {
    const key = m.modelId || m.id;
    if (seenModelKeys.has(key)) return false;
    seenModelKeys.add(key);
    return true;
  });

  const [localSearchQuery, setLocalSearchQuery] = useState("");
  const preferredSide: MenuSide = geminiStyle ? 'bottom' : 'top';
  const [side, setSide] = useState<MenuSide>(preferredSide);
  const [isPositionReady, setIsPositionReady] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [geminiMenuPosition, setGeminiMenuPosition] = useState<React.CSSProperties>({});
  const [menuAlign, setMenuAlign] = useState<'left' | 'right'>(align);
  const menuRef = useRef<HTMLDivElement>(null);

  const handleClose = () => {
    setIsClosing(true);
    setTimeout(() => {
      onClose();
    }, 150);
  };

  const calculatePosition = useCallback(() => {
    if (!triggerRef.current || !menuRef.current) return;
    const triggerRect = triggerRef.current.getBoundingClientRect();
    const menuHeight = menuRef.current.offsetHeight;
    const menuWidth = menuRef.current.offsetWidth;
    const viewportHeight = window.innerHeight;
    const spacing = geminiStyle ? 4 : 8;
    const spaceAbove = triggerRect.top;
    const spaceBelow = viewportHeight - triggerRect.bottom;

    const nextSide = chooseMenuSide({
      preferredSide,
      menuHeight,
      spacing,
      spaceAbove,
      spaceBelow,
    });
    setSide((currentSide) => currentSide === nextSide ? currentSide : nextSide);

    if (geminiStyle) {
      const effectiveWidth = menuWidth || 241;
      const isAlignLeft = align === 'left' || triggerRect.left < effectiveWidth;
      setMenuAlign(isAlignLeft ? 'left' : 'right');

      const horizontalPos = isAlignLeft
        ? { left: `${Math.max(8, Math.min(triggerRect.left, window.innerWidth - effectiveWidth - 8))}px` }
        : { right: `${Math.max(0, window.innerWidth - triggerRect.right)}px` };

      setGeminiMenuPosition({
        position: 'fixed',
        ...horizontalPos,
        ...(nextSide === 'top'
          ? { bottom: `${window.innerHeight - triggerRect.top + spacing}px` }
          : { top: `${triggerRect.bottom + spacing}px` }),
      });
    }

    if (geminiStyle) {
      // The Gemini-style picker is right-aligned with its trigger. Work out the
      // effort submenu's direction while the main picker is positioned, rather
      // than waiting for hover to mount the submenu. That keeps the indicator
      // stable before, during and after hover.
      const effectiveWidth = menuWidth || 241;
      const isAlignLeft = align === 'left' || triggerRect.left < effectiveWidth;
      const modelMenuLeft = triggerRect.right - menuWidth;
      const effectiveLeft = isAlignLeft
        ? Math.max(8, Math.min(triggerRect.left, window.innerWidth - effectiveWidth - 8))
        : modelMenuLeft;
      const effectiveRight = isAlignLeft ? effectiveLeft + effectiveWidth : triggerRect.right;
      const nextEffortSide = chooseSubmenuSide({
        submenuWidth: 220,
        spacing: 8,
        spaceLeft: (isAlignLeft ? effectiveLeft : modelMenuLeft) - 16,
        spaceRight: window.innerWidth - effectiveRight - 16,
      });
      setEffortSide((currentSide) => currentSide === nextEffortSide ? currentSide : nextEffortSide);
    }
  }, [align, geminiStyle, preferredSide, triggerRef]);

  useLayoutEffect(() => {
    calculatePosition();

    let firstFrameId = 0;
    let secondFrameId = 0;
    firstFrameId = window.requestAnimationFrame(() => {
      calculatePosition();
      secondFrameId = window.requestAnimationFrame(() => {
        calculatePosition();
        setIsPositionReady(true);
      });
    });

    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(calculatePosition);
    if (menuRef.current) observer?.observe(menuRef.current);
    if (triggerRef.current) observer?.observe(triggerRef.current);

    return () => {
      window.cancelAnimationFrame(firstFrameId);
      window.cancelAnimationFrame(secondFrameId);
      observer?.disconnect();
    };
  }, [calculatePosition, triggerRef]);

  useLayoutEffect(() => {
    if (!isEffortHovered) {
      setEffortOffset(0);
      setIsEffortPositionReady(false);
      return;
    }

    const calculateEffortPosition = () => {
      const effortMenuWrapper = effortMenuWrapperRef.current;
      const effortMenu = effortMenuRef.current;
      if (!effortMenuWrapper || !effortMenu) return;

      const previousTransform = effortMenuWrapper.style.transform;
      effortMenuWrapper.style.transform = 'none';
      const rect = effortMenu.getBoundingClientRect();
      effortMenuWrapper.style.transform = previousTransform;

      setEffortOffset(getViewportConstrainedOffset({
        bottom: rect.bottom,
        viewportHeight: window.innerHeight,
        margin: 8,
      }));
    };

    const modelMenu = menuRef.current;
    const handleModelMenuAnimationEnd = (event: AnimationEvent) => {
      if (event.target !== modelMenu) return;
      calculateEffortPosition();
      setIsEffortPositionReady(true);
    };
    modelMenu?.addEventListener('animationend', handleModelMenuAnimationEnd);
    window.addEventListener('resize', calculateEffortPosition);

    calculateEffortPosition();
    const frameId = window.requestAnimationFrame(() => {
      calculateEffortPosition();
      const isAnimating = modelMenu?.getAnimations().some((animation) => animation.playState === 'running');
      if (!isAnimating) setIsEffortPositionReady(true);
    });

    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(calculateEffortPosition);
    if (effortMenuRef.current) observer?.observe(effortMenuRef.current);

    return () => {
      window.cancelAnimationFrame(frameId);
      modelMenu?.removeEventListener('animationend', handleModelMenuAnimationEnd);
      window.removeEventListener('resize', calculateEffortPosition);
      observer?.disconnect();
    };
  }, [isEffortHovered, side]);

  useEffect(() => {
    const handleScroll = () => calculatePosition();
    const scrollContainer = document.querySelector("main");
    if (scrollContainer)
      scrollContainer.addEventListener("scroll", handleScroll, {
        passive: true,
      });
    window.addEventListener("resize", handleScroll);
    return () => {
      if (scrollContainer)
        scrollContainer.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleScroll);
    };
  }, [calculatePosition]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      const target = (event.target as Node) || (event as any).touches?.[0]?.target;
      if (triggerRef?.current && target && triggerRef.current.contains(target)) {
        return;
      }
      if (menuRef.current && target && !menuRef.current.contains(target)) {
        // Click/tap is outside menu - trigger animated close
        handleClose();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside, { passive: true });
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
    };
  }, [triggerRef]);

  const filteredModels = ALL_MODELS.filter((m: any) =>
    m.name.toLowerCase().includes(localSearchQuery.toLowerCase())
  );

  const groupMap = new Map<string, { key: string; variants: PickerModel[] }>();
  filteredModels.forEach((model: PickerModel) => {
    const key = getModelGroupKey(model);
    const group = groupMap.get(key) || { key, variants: [] };
    group.variants.push(model);
    groupMap.set(key, group);
  });

  const groupedModels = Array.from(groupMap.values()).map((group: { key: string; variants: PickerModel[] }) => ({
    ...group,
    variants: sortModelEfforts(group.variants),
  }));

  const getEffortsForGroup = (group: { key: string; variants: PickerModel[] } | undefined): PickerModel[] => {
    if (!group || group.variants.length === 0) return [];

    const base = group.variants[0];
    const provider = String(base.provider || '').toLowerCase();
    const modelId = String(base.modelId || base.id || base.name || '').toLowerCase();
    const astra = isGpt62Astra(modelId);

    const is38LiveFamily = group.variants.some((v) => {
      const mid = String(v.modelId || v.id || v.name || '').toLowerCase();
      return mid.includes('3.8-live') || mid.includes('gemini-3.8-live');
    });

    if (is38LiveFamily) {
      const liveVariant = group.variants.find((v) => {
        const mid = String(v.modelId || v.id || '').toLowerCase();
        return mid.includes('3.8-live') && !mid.includes('extended-thinking') && !mid.includes('thinking');
      }) || group.variants[0];

      const thinkingVariant = group.variants.find((v) => {
        const mid = String(v.modelId || v.id || '').toLowerCase();
        return mid.includes('extended-thinking') || mid.includes('thinking');
      }) || group.variants.find((v) => v !== liveVariant) || group.variants[0];

      const liveBaseId = liveVariant && !String(liveVariant.modelId || liveVariant.id).includes('extended-thinking')
        ? liveVariant.id
        : 'gemini-3.8-live';
      const thinkingBaseId = thinkingVariant && String(thinkingVariant.modelId || thinkingVariant.id).includes('extended-thinking')
        ? thinkingVariant.id
        : 'gemini-3.8-live-extended-thinking';

      const baseRef = liveVariant || thinkingVariant || base;

      return [
        {
          ...baseRef,
          id: liveBaseId,
          modelId: 'gemini-3.8-live',
          thinkingLevel: 0,
          thinkingLabel: 'Minimal',
          effortLabel: 'Minimal',
        },
        {
          ...baseRef,
          id: `${thinkingBaseId}::effort-1`,
          modelId: 'gemini-3.8-live-extended-thinking',
          thinkingLevel: 1,
          thinkingLabel: 'Low',
          effortLabel: 'Low',
        },
        {
          ...baseRef,
          id: `${thinkingBaseId}::effort-2`,
          modelId: 'gemini-3.8-live-extended-thinking',
          thinkingLevel: 2,
          thinkingLabel: 'Medium',
          effortLabel: 'Medium',
        },
        {
          ...baseRef,
          id: `${thinkingBaseId}::effort-3`,
          modelId: 'gemini-3.8-live-extended-thinking',
          thinkingLevel: 3,
          thinkingLabel: 'High',
          effortLabel: 'High',
        },
      ];
    }

    // Custom profiles can declare their own effort roster. Respect it before
    // falling back to Willow's provider defaults so a model with 2 or 7 levels
    // does not get an invented menu with the wrong wire values.
    const customEfforts = Array.isArray(base.reasoningEfforts)
      ? base.reasoningEfforts.filter((effort) => Number.isFinite(Number(effort.level))
        && (!astra || (Number(effort.level) > 0 && effort.value !== 'none')))
      : [];
    if (customEfforts.length > 0) {
      return customEfforts
        .sort((a: any, b: any) => Number(a.level) - Number(b.level))
        .map((effort: any) => ({
          ...base,
          id: `${base.id}::effort-${Number(effort.level)}`,
          thinkingLevel: Number(effort.level),
          thinkingLabel: effort.label,
          effortLabel: effort.label,
        }));
    }

    if (base.maxLevels === 0 && !astra) {
      const noneLabel = (base as any).noneLabel || 'None';
      return [
        {
          ...base,
          id: `${base.id}::effort-0`,
          thinkingLevel: 0,
          thinkingLabel: noneLabel,
          effortLabel: noneLabel,
        },
      ];
    }

    // A group with several saved variants already carries its own effort levels.
    // Only synthesise the "None" entry, and only when the model genuinely
    // supports it and no saved variant already covers level 0.
    if (group.variants.length > 1) {
      const variants = sortModelEfforts(group.variants);
      if (!modelSupportsNoThinking(base) || variants.some((v) => Number(v.thinkingLevel || 0) === 0)) {
        return variants;
      }
      const noneLabel = getThinkingEffortLabel({ ...base, thinkingLevel: 0, provider, modelId, thinkingLabel: undefined, effortLabel: undefined });
      return [
        {
          ...base,
          id: `${base.id}::effort-0`,
          thinkingLevel: 0,
          thinkingLabel: noneLabel,
          effortLabel: noneLabel,
        },
        ...variants,
      ];
    }

    let maxLevel = 3;
    if (provider.includes('openai') || modelId.includes('gpt')) {
      maxLevel = 6; // Low (1), Medium (2), High (3), Extra High (4), Max (5), Pro (6)
    } else if (provider.includes('anthropic') || modelId.includes('claude')) {
      maxLevel = 5; // Low (1), Medium (2), High (3), xHigh (4), Max (5)
    } else if (modelId.includes('kimi-k3')) {
      maxLevel = 4; // Low (1), Medium (2), High (3), Max (4)
    }

    // Level 0 is offered only where the request layer really sends "no thinking"
    // — see modelSupportsNoThinking. Gemini Pro and Grok deliberately have no
    // level-0 mapping, so they keep starting at Low.
    const minLevel = modelSupportsNoThinking(base) ? 0 : 1;

    const result: PickerModel[] = [];
    for (let lvl = minLevel; lvl <= maxLevel; lvl++) {
      const effortLabel = getThinkingEffortLabel({ ...base, thinkingLevel: lvl, provider, modelId, thinkingLabel: undefined, effortLabel: undefined });
      result.push({
        ...base,
        id: `${base.id}::effort-${lvl}`,
        thinkingLevel: lvl,
        thinkingLabel: effortLabel,
        effortLabel: effortLabel
      });
    }
    return result;
  };

  // `selectedId` is either a plain saved-model id or `<baseId>::effort-<n>`.
  // Everything that decides a checkmark has to compare against the base, or the
  // tick vanishes as soon as an effort level is picked.
  const selectedBaseId = selectedId ? selectedId.split('::effort-')[0] : '';
  const matchesSelection = (model: PickerModel) => {
    if (model.id === selectedId || model.id === selectedBaseId) return true;
    const modelMid = String(model.modelId || model.id || '').toLowerCase();
    const selMid = String(selectedBaseId || selectedId || '').toLowerCase();
    if (
      (modelMid.includes('3.8-live') || modelMid.includes('gemini-3.8-live')) &&
      (selMid.includes('3.8-live') || selMid.includes('gemini-3.8-live'))
    ) {
      return true;
    }
    return false;
  };

  const selectedGroup = groupedModels.find((group) =>
    group.variants.some(matchesSelection)
  ) || groupedModels[0];

  const selectedEfforts = getEffortsForGroup(selectedGroup);
  const storedEffortLevel = selectedId?.includes('::effort-')
    ? Number(selectedId.split('::effort-')[1])
    : (selectedGroup?.variants[0] as any)?.thinkingLevel;
  const base = selectedGroup?.variants[0];
  const currentEffortLevel = storedEffortLevel === 0 && isGpt62Astra(base?.modelId || base?.id) ? 1 : storedEffortLevel;

  // Falling back to level 3 keeps the previous default. `> 0` on the last
  // fallback stops a freshly added level-0 entry from being reported as the
  // default effort for models whose ceiling is below 3.
  const selectedEffort = selectedEfforts.find((model) => model.id === selectedId)
    || (currentEffortLevel !== undefined
        ? selectedEfforts.find((m) => m.thinkingLevel === currentEffortLevel)
        : undefined)
    || selectedEfforts.find((m) => m.thinkingLevel === 3)
    || selectedEfforts.find((m) => Number(m.thinkingLevel || 0) > 0)
    || selectedEfforts[0];

  const formatModelDisplayName = (m: PickerModel) => {
    const id = String(m.modelId || m.id || m.name || '').toLowerCase();
    if (id.includes('3.8-live') || id.includes('gemini-3.8-live')) {
      return 'Gemini 3.8 Live';
    }
    return m.name.replace(/\s+Extended$/gi, '');
  };

  const getModelDescription = (model: any) => {
    // Live models get the provider that runs them. The name-matching below is
    // about text-model capability ("Fastest answers"), which says nothing true
    // about a live model — and "…Flash Live" would otherwise match `flash`.
    if (isVoiceRoster) return String(model.provider || '');
    const name = String(model.name || '').toLowerCase();
    if (name.includes('flash lite')) return 'Fastest answers';
    if (name.includes('flash')) return 'All-around help';
    if (name.includes('pro')) return 'Advanced math & code';
    if (name.includes('reason') || name.includes('thinking')) return 'Complex problem solving';
    return `${model.provider || 'AI'} model`;
  };

  if (geminiStyle) {
    // Gemini's `gem-menu` fill and its `.container` shadow. Light is unmeasured and keeps Willow's.
    const mobilePanelChrome = isLight
      ? 'bg-white shadow-[0_4px_24px_rgba(0,0,0,0.12),0_2px_8px_rgba(0,0,0,0.06)]'
      : 'bg-[#1c1c1c] shadow-[0_0_20px_rgba(0,0,0,0.28)]';
    const mobileCheck = <MaterialSymbol family="luminous" name="check" size={24} weight={300} roundness={100} opticalSize={24} />;

    const geminiMenu = (
      <div
        ref={menuRef}
        role="menu"
        aria-label="Choose a model"
        className={`${geminiStyle ? 'fixed' : 'absolute right-0'} ${
          mobile
            ? `w-max min-w-[225px] max-w-[calc(100vw-16px)] ${mobilePanelChrome}`
            : `w-[241px] ${
                isLight
                  ? 'bg-white shadow-[0_4px_24px_rgba(0,0,0,0.12),0_2px_8px_rgba(0,0,0,0.06)]'
                  : 'bg-[#1f1f1f] shadow-[0_4px_24px_rgba(0,0,0,0.45),0_0_20px_rgba(255,255,255,0.05)]'
              }`
        } rounded-[20px] p-2 z-[100] overflow-visible ${!isPositionReady ? 'invisible' : ''} ${
          geminiStyle
            ? (menuAlign === 'left'
                ? (side === "top" ? "origin-bottom-left" : "origin-top-left")
                : (side === "top" ? "origin-bottom-right" : "origin-top-right"))
            : (side === "top" ? "bottom-[calc(100%+4px)] origin-bottom-right" : "top-[calc(100%+4px)] origin-top-right")
        } ${isClosing ? (side === "top" ? 'animate-dropdownCloseUp' : 'animate-dropdownClose') : (side === "top" ? 'animate-dropdownOpenUp' : 'animate-dropdownOpen')}`}
        style={{
          fontVariationSettings: '"ROND" 0, "slnt" 0, "wdth" 92, "wght" 400',
          animationPlayState: isPositionReady ? undefined : 'paused',
          ...(geminiStyle ? geminiMenuPosition : {}),
        }}
      >
        <div
          className={`${mobile ? 'max-h-[228px]' : 'max-h-[208px]'} overflow-y-auto no-scrollbar`}
          style={{ willChange: 'transform', transform: 'translateZ(0)' }}
        >
          {groupedModels.length === 0 ? (
            <div className={`px-3 py-8 text-center text-[13px] ${isLight ? 'text-black/55' : 'text-white/55'}`}>
              No models configured
            </div>
          ) : (
            groupedModels.map((group) => {
              const model = group.variants.find(matchesSelection) || group.variants[0];
              const isSelected = group.variants.some(matchesSelection);
              if (mobile) {
                return (
                  <GeminiMobileMenuRow
                    key={group.key}
                    role="menuitem"
                    onClick={() => {
                      onSelect(model.id);
                      handleClose();
                    }}
                    isLight={isLight}
                    leading={isSelected ? mobileCheck : null}
                    label={formatModelDisplayName(model)}
                    sublabel={getModelDescription(model)}
                  />
                );
              }
              return (
                <button
                  key={group.key}
                  role="menuitem"
                  onClick={() => {
                    onSelect(model.id);
                    handleClose();
                  }}
                  className={`w-full min-h-[52px] rounded-xl flex items-center text-left transition-colors ${
                    isLight
                      ? 'hover:bg-black/[0.06] focus-visible:bg-black/[0.06]'
                      : 'hover:bg-[#333537] focus-visible:bg-[#333537]'
                  } focus-visible:outline-none`}
                >
                  <span className={`w-9 shrink-0 flex items-center justify-center ${isLight ? 'text-[#1f1f1f]' : 'text-[#e6e6e6]'}`}>
                    {isSelected && <MaterialSymbol family="luminous" name="check" size={20} weight={320} roundness={100} opticalSize={20} />}
                  </span>
                  <span className="min-w-0 flex-1 pr-2 py-2 flex flex-col">
                    <span className={`truncate text-[13px] leading-[17px] font-normal ${isLight ? 'text-[#1f1f1f]' : 'text-[#e6e6e6]'} font-['Google_Sans_Flex','Google_Sans','Helvetica_Neue',sans-serif]`}>
                      {formatModelDisplayName(model)}
                    </span>
                    <span className={`truncate text-[13px] leading-[17px] font-normal ${isLight ? 'text-[rgba(0,0,0,0.55)]' : 'text-white/55'} font-['Google_Sans_Flex','Google_Sans','Helvetica_Neue',sans-serif]`}>
                      {getModelDescription(model)}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>

        {selectedEffort && (
          <>
            <div
              className={mobile
                ? `my-2 h-0 border-t ${isLight ? 'border-black/10' : 'border-white/[0.12]'}`
                : `h-px ${isLight ? 'bg-black/10' : 'bg-[#444746]'} my-2`}
              role="separator"
            />
            <div 
              className="relative"
              /*
               * Not in the mobile menu: a tap fires the emulated mouseenter and then the
               * click, so hover opened the submenu and the click's toggle shut it again.
               */
              onMouseEnter={mobile ? undefined : () => {
                setIsEffortPositionReady(false);
                setIsEffortHovered(true);
              }}
              onMouseLeave={mobile ? undefined : () => {
                setIsEffortPositionReady(false);
                setIsEffortHovered(false);
              }}
            >
              {mobile ? (
                <GeminiMobileMenuRow
                  role="menuitem"
                  aria-haspopup="menu"
                  onClick={() => {
                    setIsEffortPositionReady(false);
                    setIsEffortHovered((prev) => !prev);
                  }}
                  isLight={isLight}
                  label="Thinking Effort"
                  sublabel={getThinkingEffortLabel(selectedEffort)}
                  trailing={
                    <MaterialSymbol
                      family="luminous"
                      name={effortSide === 'left' ? 'chevron_left' : 'chevron_right'}
                      size={24}
                      weight={300}
                      roundness={100}
                      opticalSize={24}
                    />
                  }
                />
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  onClick={() => {
                    setIsEffortPositionReady(false);
                    setIsEffortHovered((prev) => !prev);
                  }}
                  className={`flex h-[48px] w-full items-center rounded-xl text-left text-[13px] ${
                    isLight
                      ? 'text-[#1f1f1f] hover:bg-black/[0.06] focus-visible:bg-black/[0.06]'
                      : 'text-[#e6e6e6] hover:bg-[#333537] focus-visible:bg-[#333537]'
                  } transition-colors focus-visible:outline-none font-['Google_Sans_Flex','Google_Sans','Helvetica_Neue',sans-serif]`}
                >
                  <span className="w-9 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block leading-[17px]">Thinking Effort</span>
                    <span className={`block truncate text-[12px] leading-4 ${isLight ? 'text-[rgba(0,0,0,0.55)]' : 'text-white/55'}`}>
                      {getThinkingEffortLabel(selectedEffort)}
                    </span>
                  </span>
                  <MaterialSymbol
                    family="google-symbols"
                    name={effortSide === 'left' ? 'keyboard_arrow_left' : 'keyboard_arrow_right'}
                    size={24}
                    weight={400}
                    roundness={100}
                    className={`mr-2 ${isLight ? 'text-[#1f1f1f]' : ''}`}
                  />
                </button>
              )}

              {isEffortHovered && (
                <div 
                  ref={effortMenuWrapperRef}
                  className={`pointer-events-auto absolute ${
                    typeof window !== 'undefined' && window.innerWidth < 500
                      ? (menuAlign === 'left' ? 'left-0 top-full mt-2' : 'right-0 top-full mt-2')
                      : (effortSide === 'left' ? 'right-full -mr-2 pr-4' : 'left-full -ml-2 pl-4')
                  } ${side === "top" ? "bottom-0" : "top-0"}`}
                  style={{ transform: `translateY(${effortOffset}px)` }}
                >
                  <div
                    ref={effortMenuRef}
                    role="menu"
                    aria-label="Thinking Effort"
                    className={`pointer-events-auto max-h-[calc(100vh-32px)] overflow-y-auto rounded-[20px] ${
                      mobile
                        ? `w-max min-w-[225px] max-w-[calc(100vw-16px)] ${mobilePanelChrome}`
                        : `w-[220px] ${
                            isLight
                              ? 'bg-white shadow-[0_4px_24px_rgba(0,0,0,0.12),0_2px_8px_rgba(0,0,0,0.06)]'
                              : 'bg-[#1f1f1f] shadow-[0_4px_18px_rgba(0,0,0,0.32)]'
                          }`
                    } p-2 gemini-chat-scrollbar ${!isEffortPositionReady ? 'invisible' : ''}`}
                  >
                    {selectedEfforts.map((model) => {
                      const isSelected =
                        !(extraEfforts ?? []).some((extra) => extra.selected) &&
                        selectedEffort?.id === model.id;
                      if (mobile) {
                        return (
                          <GeminiMobileMenuRow
                            key={model.id}
                            role="menuitemradio"
                            aria-checked={isSelected}
                            onClick={() => {
                              onSelect(model.id);
                              handleClose();
                            }}
                            isLight={isLight}
                            leading={isSelected ? mobileCheck : null}
                            label={getThinkingEffortLabel(model)}
                          />
                        );
                      }
                      return (
                        <button
                          key={model.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isSelected}
                          onClick={() => {
                            onSelect(model.id);
                            handleClose();
                          }}
                          className={`flex h-12 w-full items-center rounded-xl text-left text-[13px] ${
                            isLight
                              ? 'text-[#1f1f1f] hover:bg-black/[0.06] focus-visible:bg-black/[0.06]'
                              : 'text-[#e6e6e6] hover:bg-[#333537] focus-visible:bg-[#333537]'
                          } transition-colors focus-visible:outline-none`}
                        >
                          <span className={`flex w-9 shrink-0 items-center justify-center ${isLight ? 'text-[#1f1f1f]' : ''}`}>
                            {isSelected && <MaterialSymbol family="luminous" name="check" size={20} weight={320} roundness={100} opticalSize={20} />}
                          </span>
                          <span className="truncate pr-3 font-['Google_Sans_Flex','Google_Sans','Helvetica_Neue',sans-serif]">
                            {getThinkingEffortLabel(model)}
                          </span>
                        </button>
                      );
                    })}

                    {(extraEfforts ?? []).map((extra) => mobile ? (
                      <GeminiMobileMenuRow
                        key={extra.id}
                        role="menuitemradio"
                        aria-checked={extra.selected}
                        onClick={() => {
                          extra.onSelect();
                          handleClose();
                        }}
                        isLight={isLight}
                        leading={extra.selected ? mobileCheck : null}
                        label={
                          <>
                            {extra.label}
                            {extra.badge && (
                              <span className={`ml-2 rounded ${isLight ? 'bg-black/10 text-black/60' : 'bg-white/10 text-white/60'} px-1.5 py-px align-middle text-[10px] font-medium uppercase tracking-wide`}>
                                {extra.badge}
                              </span>
                            )}
                          </>
                        }
                      />
                    ) : (
                      <button
                        key={extra.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={extra.selected}
                        onClick={() => {
                          extra.onSelect();
                          handleClose();
                        }}
                        className={`flex h-12 w-full items-center rounded-xl text-left text-[13px] ${
                          isLight
                            ? 'text-[#1f1f1f] hover:bg-black/[0.06] focus-visible:bg-black/[0.06]'
                            : 'text-[#e6e6e6] hover:bg-[#333537] focus-visible:bg-[#333537]'
                        } transition-colors focus-visible:outline-none`}
                      >
                        <span className={`flex w-9 shrink-0 items-center justify-center ${isLight ? 'text-[#1f1f1f]' : ''}`}>
                          {extra.selected && <MaterialSymbol family="luminous" name="check" size={20} weight={320} roundness={100} opticalSize={20} />}
                        </span>
                        <span className="flex min-w-0 flex-1 items-center gap-2 pr-3 font-['Google_Sans_Flex','Google_Sans','Helvetica_Neue',sans-serif]">
                          <span className="truncate">{extra.label}</span>
                          {extra.badge && (
                            <span className={`shrink-0 rounded ${isLight ? 'bg-black/10 text-black/60' : 'bg-white/10 text-white/60'} px-1.5 py-px text-[10px] font-medium uppercase tracking-wide`}>
                              {extra.badge}
                            </span>
                          )}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    );

    // The Gemini-style picker is portalled so only the picker (and its effort
    // submenu) crosses Spark's split-pane stacking boundary. The composer
    // shell and its glow remain in their normal pane layer.
    return typeof document === 'undefined'
      ? geminiMenu
      : createPortal(geminiMenu, document.body);
  }

  return (
    <div
      ref={menuRef}
      className={`absolute right-0 w-[240px] rounded-xl flex flex-col overflow-hidden z-[100] ${
        isLight
          ? 'bg-white border border-black/10 shadow-2xl ring-0'
          : 'bg-[#1c1c1c] border border-white/10 shadow-2xl ring-1 ring-black/50'
      } ${!isPositionReady ? 'invisible' : ''} ${side === "top" ? "bottom-[calc(100%+8px)] origin-bottom-right" : "top-[calc(100%+8px)] origin-top-right"} ${isClosing ? (side === "top" ? 'animate-dropdownCloseUp' : 'animate-dropdownClose') : (side === "top" ? 'animate-dropdownOpenUp' : 'animate-dropdownOpen')}`}
      style={{ animationPlayState: isPositionReady ? undefined : 'paused' }}
    >
      <div className={`relative flex items-center px-4 py-3.5 border-b ${isLight ? 'border-black/5 bg-white' : 'border-white/5 bg-[#1c1c1c]'}`}>
        <Search
          className={`shrink-0 mr-3 ${isLight ? 'text-[#747775]' : 'text-zinc-500'}`}
          size={18}
          strokeWidth={2.5}
        />
        <input
          value={localSearchQuery}
          onChange={(e) => setLocalSearchQuery(e.target.value)}
          className={`bg-transparent text-[14px] outline-none flex-1 leading-none font-normal ${
            isLight ? 'text-[#1f1f1f] placeholder-[#747775]' : 'text-white placeholder-zinc-500'
          }`}
          placeholder="Search models..."

        />
      </div>

      <div className={`flex-1 overflow-y-auto max-h-[260px] p-2 pt-0 no-scrollbar ${isLight ? 'bg-white' : 'bg-[#1c1c1c]'}`}>
        <div className={`px-2 pt-3.5 pb-2 text-[10.5px] font-bold uppercase tracking-widest ${isLight ? 'text-[#444746]' : 'text-zinc-500'}`}>
          AVAILABLE MODELS
        </div>
        <div className="space-y-0.5">
          {filteredModels.length === 0 ? (
            <div className={`px-3 py-8 text-center text-[12px] ${isLight ? 'text-[#747775]' : 'text-zinc-500'}`}>
              {ALL_MODELS.length === 0 ? "No models configured. Add them in Settings." : "No matching models found."}
            </div>
          ) : (
            filteredModels.map((model: any) => {
              const isSelected = matchesSelection(model);
              return (
                <button
                  key={model.id}
                  onClick={() => {
                    onSelect(model.id);
                    handleClose();
                  }}
                  className={`w-full flex items-center justify-between px-3 py-[7px] rounded-lg text-[13.5px] font-medium group
                    ${
                      isSelected
                        ? "bg-[#2563eb] text-white shadow-lg shadow-blue-500/10"
                        : isLight
                          ? "text-[#1f1f1f] hover:bg-black/[0.06] hover:text-[#1f1f1f]"
                          : "text-zinc-300 hover:bg-white/5 hover:text-white"
                    }`}
                >
                  <span>{formatModelDisplayName(model)}</span>
                  <span
                    className={`text-[9px] font-bold uppercase tracking-wider opacity-60 ${
                      isSelected ? "text-white" : isLight ? "group-hover:text-zinc-600 text-zinc-500" : "group-hover:text-zinc-400"
                    }`}
                  >
                    {model.provider}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      <div className={`flex items-center h-[42px] border-t mt-0 ${isLight ? 'border-black/10 bg-white' : 'border-white/10 bg-[#1c1c1c]'}`}>
        <button
          onClick={() => { onAuthRequired?.(); handleClose(); }}
          className={`flex-1 flex items-center justify-center gap-2 text-[13px] font-medium h-full ${
            isLight ? 'text-black/70 hover:text-[#1f1f1f] hover:bg-black/[0.06]' : 'text-white/70 hover:text-white hover:bg-white/5'
          }`}
        >
          <Plus size={14} strokeWidth={2.5} />
          <span>Add new</span>
        </button>
        <div className={`w-[1px] h-4 ${isLight ? 'bg-black/10' : 'bg-white/10'}`}></div>
        <button
          onClick={() => { onAuthRequired?.(); handleClose(); }}
          className={`w-[42px] flex items-center justify-center h-full ${
            isLight ? 'text-black/60 hover:text-[#1f1f1f] hover:bg-black/[0.06]' : 'text-white/60 hover:text-white hover:bg-white/5'
          }`}
        >
          <Settings size={15} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
};
