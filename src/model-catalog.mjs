// Flows' own list of the local models it can install. Every address and size here was checked against the live site on
// 5 Nov 2026. Licences are the tag on the page we download from; "Not checked" means nobody has confirmed one yet.
// Since 0.6.193 (#225) each model is an add-on in model-addons.mjs; this list is the ones Studio can make with today,
// in the shape the installer and the Plugins page have always used.
import { ADDONS } from './model-addons.mjs';

export const MODEL_PACKS = ADDONS.filter((addon) => addon.ready).map(({ id, name, does, makes, licence, testing, page, files }) => ({ id, name, job: does, makes, licence, ...(testing ? { testing } : {}), page, files }));

export const sizeText = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
