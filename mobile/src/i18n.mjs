import { resolveLanguage, translate } from '../../src/translations.mjs';

const english = {
  'Seus PDFs no seu aparelho.': 'Your PDFs on your device.',
  'Adicionar PDFs': 'Add PDFs',
  'Adicionar PDFs e JRI': 'Add PDFs and JRI',
  'Sua biblioteca começa aqui': 'Your library starts here',
  'Escolha PDFs do seu aparelho para ler sem internet.': 'Choose PDFs from your device to read offline.',
  'Continuar leitura': 'Continue reading',
  'Remover livro': 'Remove book',
  'Voltar': 'Back',
  'Anotar trecho': 'Add note',
  'Ir para página': 'Go to page',
  'Número da página': 'Page number',
  'Os livros são salvos neste aparelho e não sincronizam com o computador.': 'Books are stored on this device and do not sync with your computer.',
  'Nenhuma nota neste livro.': 'No notes in this book.',
  'Página {page} de {total}': 'Page {page} of {total}',
  'Remover esta nota?': 'Remove this note?',
  'Remover este livro e suas notas do aparelho?': 'Remove this book and its notes from this device?',
  'Não foi possível salvar o arquivo. Verifique o espaço livre no aparelho.': 'Could not save the file. Check available storage on your device.',
  'Não foi possível abrir este PDF.': 'Could not open this PDF.',
  'Não foi possível salvar a nota.': 'Could not save the note.',
  'O PDF precisa ter texto selecionável para criar notas.': 'The PDF needs selectable text to add notes.',
  'Selecione um arquivo PDF válido.': 'Choose a valid PDF file.',
  'Selecione um arquivo PDF ou JRI válido.': 'Choose a valid PDF or JRI file.',
  'Não foi possível abrir este livro.': 'Could not open this book.',
  'Não foi possível converter este PDF.': 'Could not convert this PDF.',
  'Aguarde a página carregar.': 'Wait for the page to load.',
  'Abrir página {page}': 'Open page {page}',
  'Excluir': 'Delete',
  'Aguarde...': 'Please wait...',
  'Voltar à página {page}': 'Back to page {page}',
  'Pasta dos livros: Documentos/Entrelinhas': 'Book folder: Documents/Entrelinhas',
  'Não foi possível acessar a pasta Documentos/Entrelinhas.': 'Could not access the Documents/Entrelinhas folder.',
  'Não foi possível abrir a biblioteca.': 'Could not open the library.',
  'Preparando a pasta de livros...': 'Preparing the book folder...',
  'Migrando {name} para Documentos/Entrelinhas...': 'Moving {name} to Documents/Entrelinhas...',
  'Não foi possível remover o livro. Confira o arquivo na pasta.': 'Could not remove the book. Check the file in the folder.',
  'O tempo é contado enquanto o leitor está ativo. Páginas revisitadas contam apenas uma vez por dia.': 'Time is counted while the reader is active. Revisiting a page counts only once per day.',
  'Não foi possível registrar a sessão de leitura.': 'Could not record the reading session.',
  'Categorias': 'Categories',
  'Nenhum livro nas categorias selecionadas.': 'No books in the selected categories.'
};

export const initialLanguage = () => resolveLanguage(localStorage.getItem('entrelinhas-mobile:language'), navigator.language);

export function mobileTranslate(key, language, params = {}) {
  const text = language === 'en' ? english[key] || translate(key, 'en', params) : key;
  return text.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? `{${name}}`));
}
