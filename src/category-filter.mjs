export function toggleCategory(selected, id) {
  if (selected.has(id)) selected.delete(id);
  else selected.add(id);
}

export function selectSidebarCategory(selected, id) {
  const alreadySelected = selected.size === 1 && selected.has(id);
  selected.clear();
  if (!alreadySelected) selected.add(id);
}

export function filterBooks(books, selected) {
  if (!selected.size) return books;
  return books.filter((book) => book.categoryIds.some((id) => selected.has(id)));
}
