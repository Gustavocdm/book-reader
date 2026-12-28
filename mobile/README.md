# Entrelinhas para Android (primeira versão)

Aplicativo separado do desktop, no mesmo repositório. Interface mobile com Capacitor, Vite e PDF.js; reaproveita traduções e a resolução de links internos do projeto desktop.

## Executar

Requer Node.js **24+** (Capacitor 9), Android Studio com Android SDK e um JDK configurado pelo Android Studio. A partir de `mobile/`:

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

- Importar PDFs escolhidos pelo seletor de arquivos do aparelho; os arquivos são **copiados para o armazenamento local do app (IndexedDB)** e continuam disponíveis offline.
- Biblioteca, ficha do livro, progresso/última página, remoção e notas por livro (seleção de texto por toque; PDFs digitalizados precisam de OCR).
- Leitura com rolagem, botões de páginas e zoom, salto para página e links internos do PDF.
- Tema claro/escuro, português/inglês e botão Voltar do Android.
- PDF.js lê trechos do arquivo por demanda, sem converter o PDF inteiro em um único `ArrayBuffer`. PDFs muito grandes ainda dependem do espaço disponível e devem ser testados em aparelhos reais.

## Limites desta versão

O armazenamento mobile é **independente** do desktop: não há sincronização ou migração das notas e PDFs. Categorias, capas personalizadas, histórico detalhado e Audiobook do desktop ainda não foram portados. Não há OCR nem suporte a PDFs protegidos por senha. O APK de depuração compila, mas o comportamento do seletor de arquivos e o desempenho em aparelho Android ainda precisam de validação. O ícone nativo permanece o padrão do Capacitor.
