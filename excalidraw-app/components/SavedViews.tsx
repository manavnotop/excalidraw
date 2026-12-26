import { DEFAULT_SIDEBAR, KEYS, isArrowKey } from "@excalidraw/common";
import { useExcalidrawAPI } from "@excalidraw/excalidraw";
import {
  useEditorInterface,
  useExcalidrawContainer,
} from "@excalidraw/excalidraw/components/App.context";
import { Button } from "@excalidraw/excalidraw/components/Button";
import ConfirmDialog from "@excalidraw/excalidraw/components/ConfirmDialog";
import { FilledButton } from "@excalidraw/excalidraw/components/FilledButton";
import Trans from "@excalidraw/excalidraw/components/Trans";
import { TrashIcon, pencilIcon } from "@excalidraw/excalidraw/components/icons";
import { useI18n } from "@excalidraw/excalidraw/i18n";
import { useEffect, useRef, useState } from "react";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import { appJotaiStore, atom, useAtom } from "../app-jotai";
import { STORAGE_KEYS } from "../app_constants";
import {
  MAX_SAVED_VIEWS,
  SAVED_VIEW_NAME_MAX_LENGTH,
  createSavedView,
  loadSavedViews,
  updateSavedViews,
} from "../data/savedViews";

import "./SavedViews.scss";

import type { SavedView } from "../data/savedViews";

export const SAVED_VIEWS_TAB = "saved-views";

const JUMP_ANIMATION_DURATION = 300;

/** set when the tab is opened by a command, to move the focus into it */
const focusRequestedAtom = atom(false);

export const openSavedViews = (excalidrawAPI: ExcalidrawImperativeAPI) => {
  appJotaiStore.set(focusRequestedAtom, true);
  excalidrawAPI.toggleSidebar({
    name: DEFAULT_SIDEBAR.name,
    tab: SAVED_VIEWS_TAB,
    force: true,
  });
};

const jumpToView = (
  excalidrawAPI: ExcalidrawImperativeAPI,
  { scrollX, scrollY, zoom }: SavedView,
) => {
  const { width, height } = excalidrawAPI.getAppState();
  // the area that fills the current canvas exactly at the saved zoom, so that
  // the saved scroll and zoom are what we land on whatever the window size
  excalidrawAPI.setViewport({
    target: {
      x: -scrollX,
      y: -scrollY,
      width: width / zoom,
      height: height / zoom,
    },
    fit: "contain",
    animation: { duration: JUMP_ANIMATION_DURATION },
  });
};

/**
 * Keys that operate the focused control here, but which the editor would apply
 * to the selected elements (edit, move, delete) on top or instead.
 */
const isControlKey = (key: string) =>
  key === KEYS.ENTER ||
  key === KEYS.SPACE ||
  key === KEYS.DELETE ||
  key === KEYS.BACKSPACE ||
  isArrowKey(key);

const RenameInput = ({
  name,
  onDone,
}: {
  name: string;
  /** null if nothing should change */
  onDone: (name: string | null, trigger: "keyboard" | "blur") => void;
}) => {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);

  const isDoneRef = useRef(false);

  const finish: typeof onDone = (newName, trigger) => {
    if (!isDoneRef.current) {
      isDoneRef.current = true;
      onDone(newName, trigger);
    }
  };

  const commit = (input: HTMLInputElement, trigger: "keyboard" | "blur") => {
    const newName = input.value.trim();
    finish(newName && newName !== name ? newName : null, trigger);
  };

  const commitRef = useRef(commit);
  commitRef.current = commit;

  useEffect(() => {
    const input = inputRef.current!;
    input.focus();
    input.select();

    return () => {
      // a press outside of the sidebar closes it before the input gets blurred
      if (input.value !== input.defaultValue) {
        commitRef.current(input, "blur");
      }
    };
  }, []);

  return (
    <input
      ref={inputRef}
      type="text"
      className="saved-views__input"
      defaultValue={name}
      maxLength={SAVED_VIEW_NAME_MAX_LENGTH}
      aria-label={t("savedViews.name")}
      onBlur={(event) => commit(event.currentTarget, "blur")}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) {
          return;
        }
        if (event.key === KEYS.ENTER) {
          event.preventDefault();
          commit(event.currentTarget, "keyboard");
        } else if (event.key === KEYS.ESCAPE) {
          // cancel the rename only, instead of closing the sidebar
          event.stopPropagation();
          finish(null, "keyboard");
        }
      }}
    />
  );
};

export const SavedViews = () => {
  const { t } = useI18n();
  const excalidrawAPI = useExcalidrawAPI();
  const editorInterface = useEditorInterface();
  const { container } = useExcalidrawContainer();

  const [views, setViews] = useState(loadSavedViews);
  const [newName, setNewName] = useState("");
  const [renamedId, setRenamedId] = useState<SavedView["id"] | null>(null);
  const [viewToDelete, setViewToDelete] = useState<SavedView | null>(null);
  /** whether the last save was refused because of `MAX_SAVED_VIEWS` */
  const [isSaveRefused, setIsSaveRefused] = useState(false);

  const newNameRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const [focusRequested, setFocusRequested] = useAtom(focusRequestedAtom);

  useEffect(() => {
    if (focusRequested) {
      setFocusRequested(false);
      // the on-screen keyboard would cover the list
      if (editorInterface.formFactor !== "phone") {
        newNameRef.current?.focus();
      }
    }
  }, [focusRequested, setFocusRequested, editorInterface.formFactor]);

  // keep up with other tabs
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      // null if the whole storage was cleared
      if (
        event.key === STORAGE_KEYS.LOCAL_STORAGE_SAVED_VIEWS ||
        event.key === null
      ) {
        setViews(loadSavedViews());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  if (!excalidrawAPI) {
    return null;
  }

  const update = (updater: Parameters<typeof updateSavedViews>[0]) => {
    const nextViews = updateSavedViews(updater);
    if (nextViews) {
      setViews(nextViews);
    } else {
      excalidrawAPI.setToast({ message: t("savedViews.storeError") });
    }
    return !!nextViews;
  };

  /** focuses the view at `index`, or the closest thing there is to it */
  const focusView = (index: number) => {
    // once rendered, and after a closing dialog has moved the focus itself
    setTimeout(() => {
      const items = listRef.current?.children;
      const item = items?.[Math.min(index, items.length - 1)];
      (item?.querySelector("button") ?? newNameRef.current)?.focus();
    });
  };

  const names = new Set(views.map((view) => view.name));
  let number = views.length + 1;
  while (names.has(t("savedViews.defaultName", { number }))) {
    number++;
  }
  const defaultName = t("savedViews.defaultName", { number });

  const saveCurrentView = () => {
    // what's stored counts, as another tab may have saved views too
    const storedViews = loadSavedViews();
    if (storedViews.length >= MAX_SAVED_VIEWS) {
      setViews(storedViews);
      setIsSaveRefused(true);
      return;
    }

    const view = createSavedView(
      newName.trim() || defaultName,
      excalidrawAPI.getAppState(),
    );
    if (update((views) => [...views, view])) {
      setNewName("");
      setIsSaveRefused(false);
      setTimeout(() => {
        listRef.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
      });
    }
  };

  return (
    <div
      className="saved-views"
      onKeyDown={(event) => {
        if (isControlKey(event.key)) {
          event.stopPropagation();
        }
      }}
    >
      <div className="saved-views__form">
        <input
          ref={newNameRef}
          type="text"
          className="saved-views__input"
          value={newName}
          placeholder={defaultName}
          maxLength={SAVED_VIEW_NAME_MAX_LENGTH}
          aria-label={t("savedViews.name")}
          onChange={(event) => setNewName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === KEYS.ENTER && !event.nativeEvent.isComposing) {
              event.preventDefault();
              saveCurrentView();
            }
          }}
        />
        <FilledButton label={t("savedViews.save")} onClick={saveCurrentView} />
      </div>

      {isSaveRefused && views.length >= MAX_SAVED_VIEWS && (
        <div className="saved-views__limit" role="alert">
          {t("savedViews.limitReached", { max: MAX_SAVED_VIEWS })}
        </div>
      )}

      {views.length === 0 ? (
        <div className="saved-views__empty">
          <div className="saved-views__empty-title">
            {t("savedViews.empty")}
          </div>
          {t("savedViews.emptyHint")}
        </div>
      ) : (
        <ul
          ref={listRef}
          className="saved-views__list"
          aria-label={t("savedViews.title")}
        >
          {views.map((view, index) => (
            <li key={view.id} className="saved-views__item">
              {renamedId === view.id ? (
                <RenameInput
                  name={view.name}
                  onDone={(name, trigger) => {
                    setRenamedId(null);
                    if (name) {
                      update((views) =>
                        views.map((_view) =>
                          _view.id === view.id ? { ..._view, name } : _view,
                        ),
                      );
                    }
                    if (trigger === "keyboard") {
                      focusView(index);
                    }
                  }}
                />
              ) : (
                <>
                  <button
                    type="button"
                    className="saved-views__jump"
                    title={view.name}
                    onClick={(event) => {
                      jumpToView(excalidrawAPI, view);
                      if (editorInterface.formFactor === "phone") {
                        // the sidebar covers most of the canvas
                        excalidrawAPI.toggleSidebar({
                          name: DEFAULT_SIDEBAR.name,
                          force: false,
                        });
                      }
                      // back to the canvas, unless clicked with the keyboard
                      if (event.detail > 0) {
                        container?.focus();
                      }
                    }}
                  >
                    <span className="saved-views__name">{view.name}</span>
                    <span className="saved-views__zoom">
                      {Math.round(view.zoom * 100)}%
                    </span>
                  </button>
                  <Button
                    className="saved-views__action"
                    title={t("savedViews.rename")}
                    aria-label={`${t("savedViews.rename")}: ${view.name}`}
                    onSelect={() => setRenamedId(view.id)}
                  >
                    {pencilIcon}
                  </Button>
                  <Button
                    className="saved-views__action"
                    title={t("savedViews.delete")}
                    aria-label={`${t("savedViews.delete")}: ${view.name}`}
                    onSelect={() => setViewToDelete(view)}
                  >
                    {TrashIcon}
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {viewToDelete && (
        <ConfirmDialog
          title={t("savedViews.deleteTitle")}
          confirmText={t("savedViews.delete")}
          onConfirm={() => {
            const index = views.indexOf(viewToDelete);
            update((views) =>
              views.filter((view) => view.id !== viewToDelete.id),
            );
            setViewToDelete(null);
            focusView(index);
          }}
          onCancel={() => {
            setViewToDelete(null);
            focusView(views.indexOf(viewToDelete));
          }}
        >
          <p className="saved-views__confirm">
            <Trans
              i18nKey="savedViews.deleteConfirm"
              name={<strong>{viewToDelete.name}</strong>}
            />
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
};
