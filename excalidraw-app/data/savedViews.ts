import { randomId } from "@excalidraw/common";
import { getNormalizedZoom } from "@excalidraw/excalidraw/scene/normalize";

import type { AppState } from "@excalidraw/excalidraw/types";

import { STORAGE_KEYS } from "../app_constants";

/** a named zoom and scroll position, kept in this browser only */
export type SavedView = Readonly<{
  id: string;
  name: string;
  scrollX: number;
  scrollY: number;
  zoom: number;
}>;

export const SAVED_VIEW_NAME_MAX_LENGTH = 100;

/** how many views can be saved per browser */
export const MAX_SAVED_VIEWS = 20;

/**
 * Way past any real drawing. Further out, floats get too coarse to add a grid
 * step to, so the canvas can't be rendered reliably.
 */
const MAX_SCROLL = 1e9;

const isValidScroll = (value: unknown): value is number =>
  typeof value === "number" && Math.abs(value) <= MAX_SCROLL;

const restoreSavedView = (data: unknown): SavedView | null => {
  if (!data || typeof data !== "object") {
    return null;
  }

  const { id, name, scrollX, scrollY, zoom } = data as Partial<SavedView>;

  if (
    typeof id !== "string" ||
    !id ||
    typeof name !== "string" ||
    !name.trim() ||
    !isValidScroll(scrollX) ||
    !isValidScroll(scrollY) ||
    typeof zoom !== "number" ||
    !(zoom > 0)
  ) {
    return null;
  }

  return {
    id,
    name: name.trim().slice(0, SAVED_VIEW_NAME_MAX_LENGTH),
    scrollX,
    scrollY,
    zoom: getNormalizedZoom(zoom),
  };
};

/** Reads the saved views, leaving out whatever can't be used. Never throws. */
export const loadSavedViews = (): readonly SavedView[] => {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_SAVED_VIEWS);
    const items: unknown = data ? JSON.parse(data) : [];

    if (!Array.isArray(items)) {
      return [];
    }

    const views = new Map<SavedView["id"], SavedView>();
    for (const item of items) {
      const view = restoreSavedView(item);
      if (view && !views.has(view.id)) {
        views.set(view.id, view);
      }
    }
    return [...views.values()];
  } catch (error: any) {
    console.error("Couldn't read saved views", error);
    return [];
  }
};

/**
 * Applies `update` to what's stored right now, as another tab may have changed
 * it since it was last read.
 *
 * @returns the stored views, or null if they couldn't be stored
 */
export const updateSavedViews = (
  update: (views: readonly SavedView[]) => readonly SavedView[],
): readonly SavedView[] | null => {
  const views = update(loadSavedViews());
  try {
    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_SAVED_VIEWS,
      JSON.stringify(views),
    );
    return views;
  } catch (error: any) {
    console.error("Couldn't store saved views", error);
    return null;
  }
};

const getNameKey = (name: string) => name.trim().toLowerCase();

/** Finds the view a name is taken by, ignoring case and surrounding spaces. */
export const findSavedViewByName = (
  views: readonly SavedView[],
  name: string,
  /** the view being renamed, which may keep its own name */
  exceptId?: SavedView["id"],
) => {
  const key = getNameKey(name);
  return views.find(
    (view) => view.id !== exceptId && getNameKey(view.name) === key,
  );
};

export const createSavedView = (
  name: string,
  { scrollX, scrollY, zoom }: Pick<AppState, "scrollX" | "scrollY" | "zoom">,
): SavedView => ({ id: randomId(), name, scrollX, scrollY, zoom: zoom.value });
