import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { pdfFile, renderApp } from "./helpers.tsx";

const labels = { folderKey: (key: string, year?: number) => (year ? `${key} ${year}` : key), docType: (type: string) => type };

/** Folders are made, renamed, moved, marked and deleted. The server has the same rules: services/server/test/library.test.ts. */
describe("folders in this browser", () => {
  let ds: LocalDataSource;
  const put = (title: string, folderId: string) => ds.createDocument({ file: pdfFile(`${title}.pdf`), fileName: `${title}.pdf`, title, type: "other", folderId, pages: 1, source: { kind: "upload" } });
  const paths = async () => (await ds.listFolders()).filter((f) => !f.systemKey).map((f) => f.path);
  const refusal = (reason: string) => expect.objectContaining({ status: 409, details: { reason } });

  beforeEach(() => {
    ds = new LocalDataSource({ store: new MemoryStore(), locale: "en", labels: labels as never, seedSamples: false });
  });

  it("has every name once in a place, also after a new name or a move", async () => {
    const trips = await ds.createFolder({ name: "Trips", parentId: null });
    const lisbon = await ds.createFolder({ name: "Lisbon", parentId: trips.id });
    await expect(ds.createFolder({ name: "trips", parentId: null })).rejects.toEqual(refusal("name_taken"));
    const other = await ds.createFolder({ name: "Travel", parentId: null });
    await expect(ds.updateFolder(other.id, { name: "Trips" })).rejects.toEqual(refusal("name_taken"));
    await ds.createFolder({ name: "Lisbon", parentId: null });
    await expect(ds.updateFolder(lisbon.id, { parentId: null })).rejects.toEqual(refusal("name_taken"));
    // Nor does it go into itself, which would take it out of the list for good.
    await expect(ds.updateFolder(trips.id, { parentId: lisbon.id })).rejects.toMatchObject({ status: 400 });
    await expect(ds.updateFolder(trips.id, { parentId: trips.id })).rejects.toMatchObject({ status: 400 });
    // A stroke in a name is no folder of its own.
    await ds.updateFolder(trips.id, { name: "Trips 2026/27" });
    expect(await paths()).toEqual(["Lisbon", "Travel", "Trips 2026-27", "Trips 2026-27/Lisbon"]);
  });

  it("keeps the papers of a deleted folder in the inbox, those in the trash too, and private ones private", async () => {
    const trips = await ds.createFolder({ name: "Trips", parentId: null });
    const visa = await ds.createFolder({ name: "Visa", parentId: trips.id, sensitive: true });
    const [ticket, form, old] = [await put("Ticket", trips.id), await put("Form", visa.id), await put("Old ticket", trips.id)];
    await ds.trashDocument(old.id);
    expect(await ds.deleteFolder(trips.id)).toEqual({ moved: 2 });
    const inbox = (await ds.listFolders()).find((f) => f.systemKey === "inbox")!;
    expect(await ds.getDocument(ticket.id)).toMatchObject({ folderId: inbox.id, sensitivity: "normal" });
    expect(await ds.getDocument(form.id)).toMatchObject({ folderId: inbox.id, sensitivity: "sensitive" });
    expect((await ds.restoreDocument(old.id)).folderPath).toBe(inbox.path);
    expect(await paths()).toEqual([]);
    await expect(ds.deleteFolder(inbox.id)).rejects.toEqual(refusal("folder_in_use"));
  });

  it("makes the papers in it sensitive with the folder", async () => {
    const work = await ds.createFolder({ name: "Work", parentId: null });
    const pay = await ds.createFolder({ name: "Pay", parentId: work.id });
    const slip = await put("Pay slip", pay.id);
    await ds.updateFolder(work.id, { sensitive: true });
    expect((await ds.getDocument(slip.id)).sensitivity).toBe("sensitive");
    expect((await ds.listFolders()).find((f) => f.id === pay.id)!.sensitive).toBe(true);
  });
});

describe("the menu of a folder", () => {
  const menu = async (item: string) => {
    fireEvent.click(screen.getAllByRole("button", { name: "More actions" })[0]!);
    fireEvent.click(await screen.findByRole("menuitem", { name: item }));
    return screen.findByRole("dialog");
  };

  it("gives it another name, and takes it away", async () => {
    renderApp("/documents");
    fireEvent.click(await screen.findByRole("button", { name: "New folder" }));
    const making = await screen.findByRole("dialog");
    fireEvent.change(within(making).getByLabelText("Folder name"), { target: { value: "Trips" } });
    fireEvent.click(within(making).getByRole("button", { name: "Create" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Trips" })).toBeTruthy();

    const edit = await menu("Edit folder");
    fireEvent.change(within(edit).getByLabelText("Folder name"), { target: { value: "Inbox" } });
    fireEvent.click(within(edit).getByRole("button", { name: "Save" }));
    // It says what is wrong, where it is wrong, and stays open.
    expect(await within(edit).findByText("There is already a folder with this name here.")).toBeTruthy();
    fireEvent.change(within(edit).getByLabelText("Folder name"), { target: { value: "Travel" } });
    fireEvent.click(within(edit).getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Travel" })).toBeTruthy();

    const gone = await menu("Delete folder");
    expect(gone.textContent).toContain("The documents inside move to Inbox. Nothing is lost.");
    fireEvent.click(within(gone).getByRole("button", { name: "Delete folder" }));
    expect(await screen.findByRole("heading", { level: 1, name: "All documents" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("link", { name: /^Travel/ })).toBeNull());
  });

  it("makes the folder a paper is moved into on the way, once", async () => {
    renderApp("/d/sample_bill-pge");
    await screen.findAllByRole("button", { name: "More actions" });
    const moving = await menu("Move to…");
    fireEvent.click(within(moving).getByRole("button", { name: "New folder" }));
    expect((within(moving).getByRole("button", { name: "Move" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(moving).getByLabelText("Folder name"), { target: { value: "Flat 3B" } });
    fireEvent.change(within(moving).getByRole("combobox"), { target: { value: "" } });
    fireEvent.click(within(moving).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // In the list of folders, and above the paper itself.
    const named = () => screen.queryAllByRole("link", { name: /flat 3b$/i }).map((l) => l.textContent);
    await waitFor(() => expect(named()).toHaveLength(2));
    // The name is there already: the same folder, no second one.
    const again = await menu("Move to…");
    fireEvent.click(within(again).getByRole("button", { name: "New folder" }));
    fireEvent.change(within(again).getByLabelText("Folder name"), { target: { value: "flat 3b" } });
    fireEvent.change(within(again).getByRole("combobox"), { target: { value: "" } });
    fireEvent.click(within(again).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(named()).toEqual(expect.arrayContaining([expect.stringContaining("Flat 3B")]));
    expect(named()).toHaveLength(2);
  });

  it("does not offer to delete a folder that papers are filed into", async () => {
    renderApp("/documents?folder=sys_inbox");
    await screen.findByRole("heading", { level: 1, name: "Inbox" });
    fireEvent.click(screen.getAllByRole("button", { name: "More actions" })[0]!);
    expect(await screen.findByRole("menuitem", { name: "Edit folder" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Delete folder" })).toBeNull();
  });
});
