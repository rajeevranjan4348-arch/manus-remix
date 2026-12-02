/**
 * Independent, mutually-exclusive navigation state machine for composer menus:
 * - Plus (+) Features menu (`plus_menu`)
 * - Connectors quick interface (`connectors_menu`)
 * - Connectors Store full interface (`connectors_store`)
 *
 * Guarantees:
 * - At most one composer menu/interface is open at any time (zero overlapping menus).
 * - Back navigation returns cleanly to the exact previous interface.
 * - Outside tap / Escape closes the active interface and resets history.
 */

export type ComposerOverlayView =
  | 'none'
  | 'plus_menu'
  | 'connectors_menu'
  | 'connectors_store';

export interface ComposerMenuNavState {
  current: ComposerOverlayView;
  history: ComposerOverlayView[];
}

export const INITIAL_COMPOSER_MENU_NAV_STATE: ComposerMenuNavState = {
  current: 'none',
  history: [],
};

export function openPlusMenuState(): ComposerMenuNavState {
  return {
    current: 'plus_menu',
    history: [],
  };
}

export function setPlusMenuOpenState(
  state: ComposerMenuNavState,
  open: boolean
): ComposerMenuNavState {
  if (open) {
    return openPlusMenuState();
  }
  if (state.current === 'plus_menu') {
    return INITIAL_COMPOSER_MENU_NAV_STATE;
  }
  return state;
}

export function openConnectorsMenuState(
  state: ComposerMenuNavState
): ComposerMenuNavState {
  if (state.current === 'connectors_menu') {
    return state;
  }
  const nextHistory =
    state.current !== 'none'
      ? [...state.history.filter((v) => v !== 'connectors_menu'), state.current]
      : state.history;
  return {
    current: 'connectors_menu',
    history: nextHistory,
  };
}

export function setConnectorsMenuOpenState(
  state: ComposerMenuNavState,
  open: boolean
): ComposerMenuNavState {
  if (open) {
    return openConnectorsMenuState(state);
  }
  if (state.current === 'connectors_menu') {
    return INITIAL_COMPOSER_MENU_NAV_STATE;
  }
  return state;
}

export function openConnectorsStoreState(
  state: ComposerMenuNavState
): ComposerMenuNavState {
  if (state.current === 'connectors_store') {
    return state;
  }
  const nextHistory =
    state.current !== 'none'
      ? [...state.history.filter((v) => v !== 'connectors_store'), state.current]
      : state.history;
  return {
    current: 'connectors_store',
    history: nextHistory,
  };
}

export function setConnectorsStoreOpenState(
  state: ComposerMenuNavState,
  open: boolean
): ComposerMenuNavState {
  if (open) {
    return openConnectorsStoreState(state);
  }
  if (state.current === 'connectors_store') {
    return INITIAL_COMPOSER_MENU_NAV_STATE;
  }
  return state;
}

export function goBackComposerMenuState(
  state: ComposerMenuNavState
): ComposerMenuNavState {
  if (state.history.length === 0) {
    return INITIAL_COMPOSER_MENU_NAV_STATE;
  }
  const nextHistory = state.history.slice(0, -1);
  const previous = state.history[state.history.length - 1] ?? 'none';
  return {
    current: previous,
    history: nextHistory,
  };
}

export function closeAllComposerMenusState(): ComposerMenuNavState {
  return INITIAL_COMPOSER_MENU_NAV_STATE;
}

export function hasPreviousComposerMenu(state: ComposerMenuNavState): boolean {
  return state.history.length > 0;
}
