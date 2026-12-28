import { resolveLanguage, translate } from '../../src/translations.mjs';

const english = {
  'Seus PDFs no seu aparelho.': 'Your PDFs on your device.',
  'Adicionar PDFs': 'Add PDFs',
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
  'Aguarde a página carregar.': 'Wait for the page to load.',
  'Abrir página {page}': 'Open page {page}',
  'Excluir': 'Delete',
  'Aguarde...': 'Please wait...'
};

export const initialLanguage = () => resolveLanguage(localStorage.getItem('entrelinhas-mobile:language'), navigator.language);

export function mobileTranslate(key, language, params = {}) {
  const text = language === 'en' ? english[key] || translate(key, 'en', params) : key;
  return text.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? `{${name}}`));
}
