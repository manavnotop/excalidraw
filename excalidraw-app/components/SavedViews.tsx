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

import type {
  AppState,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";

import { appJotaiStore, atom, useAtom } from "../app-jotai";
import { STORAGE_KEYS } from "../app_constants";
import {
  MAX_SAVED_VIEWS,
  SAVED_VIEW_NAME_MAX_LENGTH,
  createSavedView,
  findSavedViewByName,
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

type RenameDraft = Readonly<{
  name: string;
  /** if the name was taken when trying to store it */
  isRefused: boolean;
  /** if that was said after the panel closed */
  isNotified?: boolean;
}>;

/**
 * What was typed but isn't stored yet. Kept outside of the panel, so that it's
 * still there after the sidebar was closed.
 */
export const savedViewDraftsAtom = atom<{
  newName: string;
  renames: Readonly<Record<SavedView["id"], RenameDraft | undefined>>;
}>({ newName: "", renames: {} });

const setRenameDraft = (id: SavedView["id"], draft: RenameDraft | undefined) =>
  appJotaiStore.set(savedViewDraftsAtom, (drafts) => ({
    ...drafts,
    renames: { ...drafts.renames, [id]: draft },
  }));

type RenameTrigger = "keyboard" | "blur" | "close";

const RenameInput = ({
  value,
  isRefused,
  onChange,
  onCommit,
  onCancel,
}: {
  value: string;
  isRefused: boolean;
  onChange: (value: string) => void;
  onCommit: (trigger: RenameTrigger) => void;
  onCancel: () => void;
}) => {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);

  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  // a refused name is still here when the panel is opened again: don't take
  // the focus then
  const shouldFocusRef = useRef(!isRefused);

  useEffect(() => {
    const input = inputRef.current!;
    if (shouldFocusRef.current) {
      input.focus();
      input.select();
    }

    return () => {
      // a press outside of the sidebar closes it before the input gets
      // blurred. (Still connected if StrictMode only simulates an unmount.)
      if (!input.isConnected) {
        onCommitRef.current("close");
      }
    };
  }, []);

  return (
    <input
      ref={inputRef}
      type="text"
      className="saved-views__input"
      value={value}
      maxLength={SAVED_VIEW_NAME_MAX_LENGTH}
      aria-label={t("savedViews.name")}
      aria-invalid={isRefused}
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => onCommit("blur")}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) {
          return;
        }
        if (event.key === KEYS.ENTER) {
          event.preventDefault();
          onCommit("keyboard");
        } else if (event.key === KEYS.ESCAPE) {
          // cancel the rename only, instead of closing the sidebar
          event.stopPropagation();
          onCancel();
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
  const [{ newName, renames }, setDrafts] = useAtom(savedViewDraftsAtom);
  const [viewToDelete, setViewToDelete] = useState<SavedView | null>(null);
  /** because of `MAX_SAVED_VIEWS`, or as the name is taken */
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

  /** for what the panel can't show itself */
  const notify = (
    message: React.ReactNode,
    toastOptions?: Omit<NonNullable<AppState["toast"]>, "message">,
  ) => {
    if (editorInterface.formFactor === "phone") {
      // toasts aren't rendered on phones
      excalidrawAPI.updateScene({ appState: { errorMessage: message } });
    } else {
      excalidrawAPI.setToast({ message, ...toastOptions });
    }
  };

  const update = (updater: Parameters<typeof updateSavedViews>[0]) => {
    const nextViews = updateSavedViews(updater);
    if (nextViews) {
      setViews(nextViews);
    } else {
      notify(t("savedViews.storeError"));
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

  const setNewName = (newName: string) =>
    setDrafts((drafts) => ({ ...drafts, newName }));

  const getDefaultName = (views: readonly SavedView[]) => {
    let number = views.length + 1;
    while (
      findSavedViewByName(views, t("savedViews.defaultName", { number }))
    ) {
      number++;
    }
    return t("savedViews.defaultName", { number });
  };

  const isFull = views.length >= MAX_SAVED_VIEWS;
  const viewWithNewName = findSavedViewByName(views, newName);

  const saveCurrentView = () => {
    // what's stored counts, as another tab may have saved views too
    const storedViews = loadSavedViews();
    if (
      storedViews.length >= MAX_SAVED_VIEWS ||
      findSavedViewByName(storedViews, newName)
    ) {
      setViews(storedViews);
      setIsSaveRefused(true);
      newNameRef.current?.focus();
      return;
    }

    const view = createSavedView(
      newName.trim() || getDefaultName(storedViews),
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

  const renameView = (view: SavedView, trigger: RenameTrigger) => {
    // from the store, as it's already gone if this is called once more by the
    // input being removed
    const draft = appJotaiStore.get(savedViewDraftsAtom).renames[view.id];
    if (!draft) {
      return;
    }

    const name = draft.name.trim();
    const storedViews = loadSavedViews();
    const isStored = storedViews.some(({ id }) => id === view.id);

    if (name && name !== view.name && isStored) {
      if (findSavedViewByName(storedViews, name, view.id)) {
        setViews(storedViews);
        const shouldNotify = trigger === "close" && !draft.isNotified;
        setRenameDraft(view.id, {
          name: draft.name,
          isRefused: true,
          isNotified: draft.isNotified || shouldNotify,
        });
        if (shouldNotify) {
          notify(
            <Trans
              i18nKey="savedViews.renameRefusedOnClose"
              name={<strong className="saved-views__taken-name">{name}</strong>}
            />,
            {
              closable: true,
              duration: 8000,
              action: {
                label: t("savedViews.title"),
                onClick: () => openSavedViews(excalidrawAPI),
              },
            },
          );
        }
        return;
      }

      const isRenamed = update((views) =>
        views.map((_view) =>
          _view.id === view.id ? { ..._view, name } : _view,
        ),
      );
      if (!isRenamed) {
        return;
      }
    }

    setRenameDraft(view.id, undefined);
    if (trigger === "keyboard") {
      focusView(views.indexOf(view));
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
          placeholder={getDefaultName(views)}
          maxLength={SAVED_VIEW_NAME_MAX_LENGTH}
          aria-label={t("savedViews.name")}
          aria-invalid={isSaveRefused && !isFull && !!viewWithNewName}
          onChange={(event) => {
            setNewName(event.target.value);
            if (!isFull) {
              setIsSaveRefused(false);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === KEYS.ENTER && !event.nativeEvent.isComposing) {
              event.preventDefault();
              saveCurrentView();
            }
          }}
        />
        <FilledButton label={t("savedViews.save")} onClick={saveCurrentView} />
      </div>

      {isSaveRefused && (isFull || viewWithNewName) && (
        <div className="saved-views__notice" role="alert">
          {isFull ? (
            t("savedViews.limitReached", { max: MAX_SAVED_VIEWS })
          ) : (
            <Trans
              i18nKey="savedViews.saveRefused"
              name={
                <strong className="saved-views__taken-name">
                  {viewWithNewName!.name}
                </strong>
              }
            />
          )}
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
          {views.map((view, index) => {
            const draft = renames[view.id];
            const viewWithDraftName =
              draft?.isRefused &&
              findSavedViewByName(views, draft.name, view.id);

            return (
              <li key={view.id} className="saved-views__item">
                {draft ? (
                  <>
                    <RenameInput
                      value={draft.name}
                      isRefused={!!viewWithDraftName}
                      onChange={(name) =>
                        setRenameDraft(view.id, { name, isRefused: false })
                      }
                      onCommit={(trigger) => renameView(view, trigger)}
                      onCancel={() => {
                        setRenameDraft(view.id, undefined);
                        focusView(index);
                      }}
                    />
                    {viewWithDraftName && (
                      <div className="saved-views__notice" role="alert">
                        <Trans
                          i18nKey="savedViews.renameRefused"
                          name={
                            <strong className="saved-views__taken-name">
                              {viewWithDraftName.name}
                            </strong>
                          }
                        />
                        <button
                          type="button"
                          className="saved-views__keep"
                          onClick={() => {
                            setRenameDraft(view.id, undefined);
                            focusView(index);
                          }}
                        >
                          <Trans
                            i18nKey="savedViews.keepName"
                            name={view.name}
                          />
                        </button>
                      </div>
                    )}
                  </>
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
                      onSelect={() =>
                        setRenameDraft(view.id, {
                          name: view.name,
                          isRefused: false,
                        })
                      }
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
            );
          })}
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
