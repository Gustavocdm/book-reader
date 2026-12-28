import { filterBooks } from '../../src/category-filter.mjs';

export function searchBooks(books, selectedCategories, input, locale) {
  const query = input.trim().toLocaleLowerCase(locale);
  const categoryBooks = filterBooks(books, selectedCategories);
  return query
    ? categoryBooks.filter((book) => book.name.toLocaleLowerCase(locale).includes(query))
    : categoryBooks;
}

export function progressPercent(page, total) {
  return Number.isSafeInteger(page) && Number.isSafeInteger(total) && total > 0
    ? Math.max(0, Math.min(100, Math.round(page / total * 100)))
    : 0;
}
