import { KEYS } from "@excalidraw/common";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import { Keyboard } from "@excalidraw/excalidraw/tests/helpers/ui";
import {
  act,
  fireEvent,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
  screen,
  unmountComponent,
  waitFor,
  within,
} from "@excalidraw/excalidraw/tests/test-utils";
import { vi } from "vitest";

import type { NormalizedZoomValue } from "@excalidraw/excalidraw/types";

import ExcalidrawApp from "../App";
import { STORAGE_KEYS } from "../app_constants";
import { openSavedViews } from "../components/SavedViews";
import { MAX_SAVED_VIEWS, loadSavedViews } from "../data/savedViews";

import type { SavedView } from "../data/savedViews";

vi.mock("../../excalidraw-app/data/firebase.ts", () => ({
  loadFilesFromFirebase: async () => ({ loadedFiles: [], erroredFiles: [] }),
}));

const { h } = window;

const KEY = STORAGE_KEYS.LOCAL_STORAGE_SAVED_VIEWS;

const createView = (index: number): SavedView => ({
  id: `view-${index}`,
  name: `Area ${index}`,
  scrollX: index * 100,
  scrollY: index * -50,
  zoom: 1,
});

const store = (data: unknown) =>
  localStorage.setItem(
    KEY,
    typeof data === "string" ? data : JSON.stringify(data),
  );

const storedNames = () => loadSavedViews().map((view) => view.name);

describe("loadSavedViews()", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("returns no views if there's nothing usable stored", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect(loadSavedViews()).toEqual([]);
    for (const data of ["{not json", "null", "42", '"text"', "{}", "[[]]"]) {
      store(data);
      expect(loadSavedViews()).toEqual([]);
    }
  });

  it("returns no views if the storage can't be accessed", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const getItem = vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(loadSavedViews()).toEqual([]);
    expect(getItem).toHaveBeenCalled();
  });

  it("keeps the usable views only", () => {
    const view = createView(1);
    store([
      null,
      view,
      { ...view, name: "same id" },
      { ...view, id: 2 },
      { ...view, id: "no-name", name: "  " },
      { ...view, id: "null-scroll", scrollX: null },
      { ...view, id: "text-scroll", scrollY: "10" },
      { ...view, id: "far-scroll", scrollY: 1e300 },
      { ...view, id: "no-zoom", zoom: undefined },
      { ...view, id: "zero-zoom", zoom: 0 },
      { ...view, id: "huge-zoom", zoom: 1e6 },
    ]);
    expect(loadSavedViews()).toEqual([
      view,
      { ...view, id: "huge-zoom", zoom: 30 },
    ]);
  });
});

describe("saved views", () => {
  const setView = (scrollX: number, scrollY: number, zoom: number) =>
    API.setAppState({
      scrollX,
      scrollY,
      zoom: { value: zoom as NormalizedZoomValue },
    });

  const expectView = async (scrollX: number, scrollY: number, zoom: number) => {
    await waitFor(() => {
      expect(h.state.zoom.value).toBe(zoom);
      expect(h.state.scrollX).toBeCloseTo(scrollX);
      expect(h.state.scrollY).toBeCloseTo(scrollY);
    });
  };

  const openPanel = async () => {
    act(() => openSavedViews(h.app.api));
    return screen.findByPlaceholderText(/^View \d+$/);
  };

  const nameInput = () =>
    screen.getByPlaceholderText<HTMLInputElement>(/^View \d+$/);

  const save = (name: string) => {
    fireEvent.change(nameInput(), { target: { value: name } });
    fireEvent.keyDown(nameInput(), { key: KEYS.ENTER });
  };

  const jumpButton = (name: string) => screen.getByTitle(name);

  const renameTo = (from: string, to: string, key: string) => {
    fireEvent.click(screen.getByLabelText(`Rename: ${from}`));
    const input = screen.getByDisplayValue(from);
    fireEvent.change(input, { target: { value: to } });
    fireEvent.keyDown(input, { key });
  };

  const renderApp = async () => {
    await render(<ExcalidrawApp />);
    await waitFor(() => expect(h.state.isLoading).toBe(false));
  };

  const { scrollIntoView } = HTMLElement.prototype;

  beforeAll(() => {
    // the canvas needs a size to be navigated
    mockBoundingClientRect({ width: 1200, height: 800 });
    // missing in jsdom
    HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  afterAll(() => {
    restoreOriginalGetBoundingClientRect();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
  });

  beforeEach(async () => {
    localStorage.clear();
    await renderApp();
  });

  afterEach(() => vi.restoreAllMocks());

  it("saves the current view and jumps back to it, also after a reload", async () => {
    expect(await openPanel()).toHaveFocus();
    setView(-1234.5, 678.25, 0.4);
    save("  Login flow ");
    expect(nameInput().value).toBe("");
    // unnamed
    setView(10, 20, 2);
    fireEvent.click(screen.getByRole("button", { name: "Save view" }));
    expect(storedNames()).toEqual(["Login flow", "View 2"]);

    unmountComponent();
    await renderApp();
    await openPanel();

    fireEvent.click(jumpButton("Login flow"));
    await expectView(-1234.5, 678.25, 0.4);
    fireEvent.click(jumpButton("View 2"));
    await expectView(10, 20, 2);
  });

  it("doesn't change the drawing or the history", async () => {
    const rectangle = API.createElement({ type: "rectangle", x: 5, y: 5 });
    API.updateScene({ elements: [rectangle] });
    API.setSelectedElements([rectangle]);
    const elements = JSON.stringify(h.elements);
    const undoCount = h.history.undoStack.length;
    const redoCount = h.history.redoStack.length;

    await openPanel();
    setView(300, 400, 0.5);
    save("Here");
    setView(0, 0, 1);
    fireEvent.click(jumpButton("Here"));
    await expectView(300, 400, 0.5);

    expect(JSON.stringify(h.elements)).toBe(elements);
    expect(h.history.undoStack.length).toBe(undoCount);
    expect(h.history.redoStack.length).toBe(redoCount);
  });

  it("doesn't leave an undo step for a later change to pick up", async () => {
    await openPanel();
    setView(300, 400, 0.5);
    save("Here");
    setView(0, 0, 1);
    fireEvent.click(jumpButton("Here"));
    await expectView(300, 400, 0.5);

    const undoCount = h.history.undoStack.length;
    API.updateScene({
      elements: [API.createElement({ type: "rectangle" })],
      captureUpdate: "IMMEDIATELY",
    });
    expect(h.history.undoStack.length).toBe(undoCount + 1);
    act(() => Keyboard.undo());
    expect(h.elements.filter((element) => !element.isDeleted)).toEqual([]);
    // the view stays where it was
    await expectView(300, 400, 0.5);
  });

  it("keeps the keys used in the panel from the selected elements", async () => {
    const rectangle = API.createElement({ type: "rectangle", x: 5, y: 5 });
    API.updateScene({ elements: [rectangle] });
    API.setSelectedElements([rectangle]);
    await openPanel();
    save("Here");

    for (const key of [KEYS.ENTER, KEYS.DELETE, KEYS.ARROW_RIGHT]) {
      fireEvent.keyDown(jumpButton("Here"), { key });
    }
    expect(h.elements).toEqual([
      expect.objectContaining({ x: 5, y: 5, isDeleted: false }),
    ]);
    expect(h.state.editingTextElement).toBe(null);
  });

  it("renames a view, or leaves it alone if cancelled or left empty", async () => {
    store([createView(1)]);
    await openPanel();

    renameTo("Area 1", "Changed", KEYS.ESCAPE);
    expect(storedNames()).toEqual(["Area 1"]);
    // only the rename was cancelled
    expect(h.state.openSidebar).not.toBe(null);

    renameTo("Area 1", "  ", KEYS.ENTER);
    expect(storedNames()).toEqual(["Area 1"]);

    renameTo("Area 1", "Checkout", KEYS.ENTER);
    await waitFor(() => expect(jumpButton("Checkout")).toHaveFocus());
    expect(loadSavedViews()).toEqual([{ ...createView(1), name: "Checkout" }]);
  });

  it("keeps the new name if the sidebar closes while renaming", async () => {
    store([createView(1)]);
    await openPanel();

    fireEvent.click(screen.getByLabelText("Rename: Area 1"));
    fireEvent.change(screen.getByDisplayValue("Area 1"), {
      target: { value: "Checkout" },
    });
    API.setAppState({ openSidebar: null });
    await waitFor(() => expect(storedNames()).toEqual(["Checkout"]));
  });

  it("deletes a view once confirmed", async () => {
    store([createView(1), createView(2)]);
    await openPanel();

    fireEvent.click(screen.getByLabelText("Delete: Area 1"));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Cancel",
      }),
    );
    expect(storedNames()).toEqual(["Area 1", "Area 2"]);

    fireEvent.click(screen.getByLabelText("Delete: Area 1"));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Delete",
      }),
    );
    expect(storedNames()).toEqual(["Area 2"]);
    await waitFor(() => expect(jumpButton("Area 2")).toHaveFocus());
  });

  it("refuses to save more views than allowed, and says why", async () => {
    const views = Array.from({ length: MAX_SAVED_VIEWS - 1 }, (_, index) =>
      createView(index),
    );
    store(views);
    await openPanel();

    save("Last one");
    expect(loadSavedViews().length).toBe(MAX_SAVED_VIEWS);
    expect(screen.queryByRole("alert")).toBe(null);

    save("One too many");
    expect(storedNames()).toEqual([
      ...views.map((view) => view.name),
      "Last one",
    ]);
    expect(screen.getByRole("alert").textContent).toMatch(
      /wasn't saved.*20 saved views.*Delete one/,
    );
    // to save it once there's room
    expect(nameInput().value).toBe("One too many");

    fireEvent.click(screen.getByLabelText("Delete: Area 0"));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Delete",
      }),
    );
    expect(screen.queryByRole("alert")).toBe(null);
    fireEvent.keyDown(nameInput(), { key: KEYS.ENTER });
    expect(storedNames()).toContain("One too many");
    expect(loadSavedViews().length).toBe(MAX_SAVED_VIEWS);
  });

  it("counts and keeps the views saved in another tab", async () => {
    await openPanel();
    // without a `storage` event, as if it was still on its way
    store([createView(1)]);
    save("Mine");
    expect(storedNames()).toEqual(["Area 1", "Mine"]);

    store(Array.from({ length: MAX_SAVED_VIEWS }, (_, i) => createView(i)));
    save("One too many");
    expect(screen.getByRole("alert")).not.toBe(null);
    expect(loadSavedViews().length).toBe(MAX_SAVED_VIEWS);

    store([createView(3)]);
    fireEvent(window, new StorageEvent("storage", { key: KEY }));
    expect(screen.queryByTitle("Mine")).toBe(null);
    expect(jumpButton("Area 3")).not.toBe(null);
  });

  it("opens with broken data, which can be saved over", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    store("{broken");
    await openPanel();
    expect(screen.getByText("No saved views yet")).not.toBe(null);
    save("Works");
    expect(storedNames()).toEqual(["Works"]);
  });

  it("says so if the view can't be stored", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await openPanel();
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    save("Lost");
    await waitFor(() =>
      expect(h.state.toast?.message).toMatch(/Couldn't save your views/),
    );
    expect(nameInput().value).toBe("Lost");
    expect(screen.queryByTitle("Lost")).toBe(null);
  });
});
