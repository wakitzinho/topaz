import { beforeEach, describe, expect, it } from 'vitest';
import {
  LEFT_SIDEBAR_DEFAULT,
  LEFT_SIDEBAR_MAX,
  LEFT_SIDEBAR_MIN,
  clampLeftWidth,
  useUiStore,
} from './store';

describe('clampLeftWidth', () => {
  it('keeps widths within the design range', () => {
    expect(clampLeftWidth(100)).toBe(LEFT_SIDEBAR_MIN);
    expect(clampLeftWidth(999)).toBe(LEFT_SIDEBAR_MAX);
    expect(clampLeftWidth(263.6)).toBe(264);
  });
});

describe('ui store', () => {
  beforeEach(() => {
    useUiStore.setState({ left: {} });
  });

  it('defaults to an open sidebar at the design width', () => {
    const state = useUiStore.getState().left;
    expect(state.main).toBeUndefined();
    expect(LEFT_SIDEBAR_DEFAULT).toBe(260);
  });

  it('tracks sidebar state per vault', () => {
    useUiStore.getState().toggleLeft('main');
    expect(useUiStore.getState().left.main).toEqual({ open: false, width: 260 });

    useUiStore.getState().toggleLeft('main');
    expect(useUiStore.getState().left.main?.open).toBe(true);

    useUiStore.getState().setLeftWidth('main', 900);
    expect(useUiStore.getState().left.main?.width).toBe(400);
    expect(useUiStore.getState().left.other).toBeUndefined();
  });
});
