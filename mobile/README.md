# Entrelinhas para Android (primeira versão)

Aplicativo separado do desktop, no mesmo repositório. Interface mobile com Capacitor, Vite e PDF.js; reaproveita traduções e a resolução de links internos do projeto desktop.

## Executar

Requer Node.js **24+** (Capacitor 9), Android Studio com Android SDK e **JDK 21** (usado pelo plugin de arquivos). A partir de `mobile/`:

```bash
npm install
npm run dev
```

Para gerar/abrir o projeto Android (já criado em `mobile/android/`):

```bash
npm run android:sync
npm run android:open
```

No Android Studio, aguarde a sincronização Gradle e execute em um aparelho/emulador ou gere o APK pelo menu **Build**. Sempre que alterar a interface, execute `npm run android:sync` novamente antes de recompilar. `npm run build`, `npm run check` e `npm test` verificam o lado web; a compilação nativa requer Android SDK/JDK.

Para gerar um PDF pequeno de duas páginas para testes manuais, execute `node scripts/create-fixture.mjs`.

## O que já funciona

- Importar PDFs escolhidos pelo seletor de arquivos do aparelho; no Android o app cria **Documentos/Entrelinhas** no armazenamento compartilhado e copia os PDFs para lá, com leitura offline por blocos. Livros importados na versão anterior são migrados automaticamente quando a nova versão abre (a cópia original só é removida após a migração terminar).
- Biblioteca com busca por título, miniaturas da primeira página e percentual de progresso nos cartões; ficha do livro com páginas e percentual, remoção e notas por livro (seleção de texto por toque; PDFs digitalizados precisam de OCR).
- Categorias criadas no app, associação de um livro a várias categorias e filtros combináveis na biblioteca.
- Histórico diário na ficha do livro: apenas sessões com pelo menos 30 segundos de leitura ativa contam nas sessões, páginas distintas, tempo e média por página. Começa a registrar dados após a instalação desta versão; sessões anteriores não podem ser reconstruídas apenas do progresso salvo.
- Leitura com rolagem, botões de páginas e zoom, deslizar horizontalmente para virar páginas quando não há zoom, salto para página e links internos do PDF. O topo e o rodapé de navegação começam ocultos: toque na página para mostrá-los ou escondê-los. Depois de um salto por número, nota ou link, aparece **Voltar à página**; virar a página normalmente dispensa o retorno.
- Tema claro/escuro, português/inglês e botão Voltar do Android.
- PDF.js lê trechos do arquivo por demanda, sem converter o PDF inteiro em um único `ArrayBuffer`. PDFs muito grandes ainda dependem do espaço disponível e devem ser testados em aparelhos reais.

## Limites desta versão

O armazenamento mobile é **independente** do desktop: não há sincronização ou migração entre aparelhos. A pasta pública guarda **PDFs**, mas progresso, miniaturas, histórico, categorias e notas continuam nos dados internos do aplicativo (removidos se ele for desinstalado). Remover um livro pelo app também remove sua cópia nessa pasta; arquivos colocados manualmente na pasta por outros apps não são importados automaticamente. No navegador, sem Android, os PDFs continuam no IndexedDB. Capas personalizadas e Audiobook do desktop ainda não foram portados. Não há OCR nem suporte a PDFs protegidos por senha. O ícone nativo permanece o padrão do Capacitor.
