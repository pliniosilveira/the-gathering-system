// Campaign storage. DriveStore keeps each campaign in a Google Drive folder: three Google Docs that the GM
// reads and writes as long-term memory, plus state.json for the table. LocalStore keeps the same shape in
// this browser's localStorage, for playing without a Google account.

export const DOCS = {
  campaign_log: "Campaign log",
  world_state: "World state",
  characters: "Characters",
};

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const DOCS_API = "https://docs.googleapis.com/v1";
const FOLDER = "application/vnd.google-apps.folder";
const GDOC = "application/vnd.google-apps.document";

export function textToHtml(text) {
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  return String(text || "")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const h = p.match(/^(#{1,3})\s+(.*)$/);
      if (h) return `<h${h[1].length}>${esc(h[2])}</h${h[1].length}>`;
      return `<p>${esc(p).replace(/\n/g, "<br>")}</p>`;
    })
    .join("\n");
}

export function mergeDoc(existing, mode, text, heading) {
  if (mode === "replace") return text.trim();
  const entry = (heading ? `## ${heading}\n\n` : "") + text.trim();
  return existing.trim() ? `${existing.trim()}\n\n${entry}` : entry;
}

/* ---------------- Local ---------------- */

export class LocalStore {
  kind = "local";
  label = "This browser";
  _all() { try { return JSON.parse(localStorage.getItem("tgs.local.campaigns") || "{}"); } catch { return {}; } }
  _put(all) { localStorage.setItem("tgs.local.campaigns", JSON.stringify(all)); }
  async listCampaigns() {
    return Object.entries(this._all()).map(([id, c]) => ({ id, name: c.name, modified: c.modified }))
      .sort((a, b) => (b.modified || "").localeCompare(a.modified || ""));
  }
  async createCampaign(name, state, docs) {
    const all = this._all();
    const id = "local-" + Date.now().toString(36);
    all[id] = { name, modified: new Date().toISOString(), state, docs: { ...docs } };
    this._put(all);
    return { id, docLinks: {} };
  }
  async loadState(id) { return this._all()[id]?.state || null; }
  async saveState(id, state) {
    const all = this._all();
    if (!all[id]) return;
    all[id].state = state;
    all[id].modified = new Date().toISOString();
    this._put(all);
  }
  async readDoc(id, docKey) { return this._all()[id]?.docs?.[docKey] || ""; }
  async writeDoc(id, docKey, mode, text, heading) {
    const all = this._all();
    const before = all[id].docs[docKey] || "";
    all[id].docs[docKey] = mergeDoc(before, mode, text, heading);
    this._put(all);
  }
  async deleteCampaign(id) { const all = this._all(); delete all[id]; this._put(all); }
}

/* ---------------- public Google Docs (read only, no sign-in) ---------------- */

export function publicDocId(url) {
  return /docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,})/.exec(url || "")?.[1] || null;
}

/** Reads a Google Doc shared as "Anyone with the link" as plain text. Google sends CORS headers for this export. */
export async function fetchPublicDoc(url) {
  const id = publicDocId(url);
  if (!id) throw new Error("That is not a Google Docs link. It should look like docs.google.com/document/d/…");
  const notShared = "Google did not let the page read this doc. In Google Docs, click Share → General access → “Anyone with the link”, then try again.";
  let res;
  try {
    res = await fetch(`https://docs.google.com/document/d/${id}/export?format=txt`, { credentials: "omit", cache: "no-store" });
  } catch {
    throw new Error(notShared); // a private doc redirects to a sign-in page without CORS headers, which fails here
  }
  if (!res.ok) throw new Error(res.status === 404 ? "Google says this doc does not exist. Check the link." : notShared);
  const text = (await res.text()).replace(/^﻿/, "").replace(/\r\n/g, "\n");
  if (/^\s*<!DOCTYPE html/i.test(text)) throw new Error(notShared);
  return text;
}

/* ---------------- Google Drive ---------------- */

export class NeedsGoogleSignIn extends Error {}

const scripts = new Map();
function loadScript(src) {
  if (!scripts.has(src)) scripts.set(src, new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.async = true;
    el.onload = resolve;
    el.onerror = () => { scripts.delete(src); reject(new Error(`Could not load ${new URL(src).host}.`)); };
    document.head.appendChild(el);
  }));
  return scripts.get(src);
}
const loadGis = () => loadScript("https://accounts.google.com/gsi/client");

export class DriveStore {
  kind = "drive";
  label = "Google Drive";
  constructor(clientId) {
    this.clientId = clientId;
    this.token = null;
    this.expires = 0;
    this.stateFiles = new Map();
  }

  /** Must run from a click: it opens Google's consent popup. */
  async signIn() {
    await loadGis();
    return new Promise((resolve, reject) => {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: this.clientId,
        scope: SCOPE,
        callback: (r) => {
          if (r.error) return reject(new Error(r.error_description || r.error));
          this.token = r.access_token;
          this.expires = Date.now() + (Number(r.expires_in) - 60) * 1000;
          resolve();
        },
        error_callback: (e) => reject(new Error(e.message || e.type || "Google sign-in was closed.")),
      });
      client.requestAccessToken({ prompt: this.token ? "" : "consent" });
    });
  }

  get signedIn() { return !!this.token && Date.now() < this.expires; }

  async _fetch(url, init = {}) {
    if (!this.signedIn) throw new NeedsGoogleSignIn("Your Google session expired.");
    const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${this.token}`, ...(init.headers || {}) } });
    if (res.status === 401) { this.token = null; throw new NeedsGoogleSignIn("Your Google session expired."); }
    if (!res.ok) {
      let msg = `${res.status}`;
      try { msg = (await res.json()).error?.message || msg; } catch { /* keep the status */ }
      throw new Error(`Google Drive: ${msg}`);
    }
    return res;
  }

  async _multipart(metadata, mime, body, fields = "id,webViewLink") {
    const boundary = "tgs" + Math.random().toString(36).slice(2);
    const payload =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\nContent-Type: ${mime}; charset=UTF-8\r\n\r\n${body}\r\n--${boundary}--`;
    const res = await this._fetch(`${UPLOAD}/files?uploadType=multipart&fields=${fields}`, {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body: payload,
    });
    return res.json();
  }

  async listCampaigns() {
    const q = encodeURIComponent(`mimeType='${FOLDER}' and appProperties has { key='tgs' and value='campaign' } and trashed=false`);
    const res = await this._fetch(`${DRIVE}/files?q=${q}&fields=files(id,name,modifiedTime,appProperties,webViewLink)&orderBy=modifiedTime desc&pageSize=50`);
    const { files } = await res.json();
    return files.map((f) => ({ id: f.id, name: f.appProperties?.title || f.name, modified: f.modifiedTime, link: f.webViewLink }));
  }

  /**
   * Opens Google's file picker so the player can hand the game one existing doc or text file.
   * Picking is what grants the drive.file scope access to that file. Needs a Google API key.
   */
  async pickFile(googleApiKey, title) {
    if (!this.signedIn) throw new NeedsGoogleSignIn("Your Google session expired.");
    await loadScript("https://apis.google.com/js/api.js");
    await new Promise((resolve) => gapi.load("picker", resolve));
    const P = google.picker;
    return new Promise((resolve) => {
      const view = new P.DocsView(P.ViewId.DOCS).setMimeTypes(`${GDOC},text/plain,text/markdown`).setMode(P.DocsViewMode.LIST).setIncludeFolders(true);
      new P.PickerBuilder()
        .addView(view)
        .setTitle(title)
        .setOAuthToken(this.token)
        .setDeveloperKey(googleApiKey)
        .setAppId(this.clientId.split("-")[0]) // the project number is the first part of the OAuth client ID
        .setCallback((d) => {
          if (d.action === P.Action.PICKED) resolve({ id: d.docs[0].id, name: d.docs[0].name, mime: d.docs[0].mimeType, link: d.docs[0].url });
          else if (d.action === P.Action.CANCEL) resolve(null);
        })
        .build()
        .setVisible(true);
    });
  }

  async readFile(id, mime) {
    const url = mime && mime !== GDOC ? `${DRIVE}/files/${id}?alt=media` : `${DRIVE}/files/${id}/export?mimeType=text/plain`;
    const res = await this._fetch(url);
    return (await res.text()).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  }

  /** existing: {docKey: {id, mime, link}} for docs the player already has; the GM keeps writing to those. */
  async createCampaign(name, state, docs, existing = {}) {
    const folderRes = await this._fetch(`${DRIVE}/files?fields=id,webViewLink`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: `The Gathering System: ${name}`, mimeType: FOLDER, appProperties: { tgs: "campaign", title: name } }),
    });
    const folder = await folderRes.json();
    const docIds = {};
    const docMimes = {};
    const docLinks = { folder: folder.webViewLink };
    for (const [docKey, title] of Object.entries(DOCS)) {
      if (existing[docKey]) {
        docIds[docKey] = existing[docKey].id;
        docMimes[docKey] = existing[docKey].mime;
        docLinks[docKey] = existing[docKey].link;
        continue;
      }
      const f = await this._multipart({ name: title, mimeType: GDOC, parents: [folder.id], appProperties: { tgs: docKey } }, "text/html", textToHtml(docs[docKey] || ""));
      docIds[docKey] = f.id;
      docLinks[docKey] = f.webViewLink;
    }
    state.drive = { docIds, docLinks, docMimes };
    const sf = await this._multipart({ name: "state.json", mimeType: "application/json", parents: [folder.id], appProperties: { tgs: "state" } }, "application/json", JSON.stringify(state));
    this.stateFiles.set(folder.id, sf.id);
    return { id: folder.id, docLinks };
  }

  async _stateFile(folderId) {
    if (this.stateFiles.has(folderId)) return this.stateFiles.get(folderId);
    const q = encodeURIComponent(`'${folderId}' in parents and name='state.json' and trashed=false`);
    const res = await this._fetch(`${DRIVE}/files?q=${q}&fields=files(id)`);
    const id = (await res.json()).files[0]?.id;
    if (!id) throw new Error("This campaign folder has no state.json.");
    this.stateFiles.set(folderId, id);
    return id;
  }

  async loadState(folderId) {
    const id = await this._stateFile(folderId);
    const res = await this._fetch(`${DRIVE}/files/${id}?alt=media`);
    return res.json();
  }

  async saveState(folderId, state) {
    const id = await this._stateFile(folderId);
    await this._fetch(`${UPLOAD}/files/${id}?uploadType=media`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify(state),
    });
  }

  async readDoc(folderId, docKey, state) {
    return this.readFile(state.drive.docIds[docKey], state.drive.docMimes?.[docKey]);
  }


  /** Google Docs cannot be appended to through Drive alone, so the doc is read, merged and re-uploaded as HTML. */
  async writeDoc(folderId, docKey, mode, text, heading, state) {
    const id = state.drive.docIds[docKey];
    const mime = state.drive.docMimes?.[docKey];
    const own = state.protectedDocs?.includes(docKey);
    if (mode === "append" && (!mime || mime === GDOC)) {
      // Inserting at the end keeps the player's formatting; re-uploading would flatten the whole doc.
      try {
        const add = `\n\n${heading ? `${heading}\n\n` : ""}${text.trim()}\n`;
        await this._fetch(`${DOCS_API}/documents/${id}:batchUpdate`, {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=UTF-8" },
          body: JSON.stringify({ requests: [{ insertText: { endOfSegmentLocation: {}, text: add } }] }),
        });
        return;
      } catch (e) {
        if (e instanceof NeedsGoogleSignIn) throw e;
        if (own) throw new Error(`Could not add to your doc without changing its formatting. Enable the Google Docs API in your Google Cloud project. (${e.message})`);
      }
    }
    const before = mode === "append" ? await this.readDoc(folderId, docKey, state) : "";
    const merged = mergeDoc(before, mode, text, heading);
    const isDoc = !mime || mime === GDOC;
    await this._fetch(`${UPLOAD}/files/${id}?uploadType=media`, {
      method: "PATCH",
      headers: { "Content-Type": `${isDoc ? "text/html" : mime}; charset=UTF-8` },
      body: isDoc ? textToHtml(merged) : merged,
    });
  }
}
