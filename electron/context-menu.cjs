// The right-click menu. Electron shows none by itself, so a misspelt word was underlined in red but right-click offered
// nothing (Naveen, 7 Nov 2026). This builds the menu from what Chromium says about the click: spelling suggestions for a
// misspelt word in a text box, Add to dictionary, then Cut, Copy, Paste and Select all as they apply.

/** The menu items for one right-click. params is Electron's context-menu params; it returns plain items, no Electron. */
function contextMenuItems(params = {}) {
  const items = [];
  const flags = params.editFlags || {};
  const word = String(params.misspelledWord || '');
  const suggestions = Array.isArray(params.dictionarySuggestions) ? params.dictionarySuggestions.slice(0, 6) : [];
  if (params.isEditable && word) {
    if (suggestions.length) for (const s of suggestions) items.push({ label: s, action: 'replace', word: s, bold: true });
    else items.push({ label: 'No spelling suggestions', enabled: false });
    items.push({ label: `Add "${word}" to dictionary`, action: 'learn', word });
    items.push({ type: 'separator' });
  }
  if (params.isEditable) {
    items.push({ label: 'Cut', role: 'cut', enabled: !!flags.canCut });
    items.push({ label: 'Copy', role: 'copy', enabled: !!flags.canCopy });
    items.push({ label: 'Paste', role: 'paste', enabled: !!flags.canPaste });
    items.push({ type: 'separator' });
    items.push({ label: 'Select all', role: 'selectAll', enabled: flags.canSelectAll !== false });
  } else if (String(params.selectionText || '').trim()) {
    items.push({ label: 'Copy', role: 'copy', enabled: true });
  }
  while (items.length && items[items.length - 1].type === 'separator') items.pop();
  return items;
}

/** Shows the menu on every right-click in the window. */
function attachContextMenu(contents, { Menu }) {
  contents.on('context-menu', (_event, params) => {
    const items = contextMenuItems(params);
    if (!items.length) return;
    const template = items.map((item) => {
      if (item.type === 'separator') return { type: 'separator' };
      if (item.action === 'replace') return { label: item.label, click: () => contents.replaceMisspelling(item.word) };
      if (item.action === 'learn') return { label: item.label, click: () => contents.session.addWordToSpellCheckerDictionary(item.word) };
      return { label: item.label, role: item.role, enabled: item.enabled !== false };
    });
    Menu.buildFromTemplate(template).popup();
  });
}

module.exports = { contextMenuItems, attachContextMenu };
