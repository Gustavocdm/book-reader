# Entrelinhas

Leitor desktop de PDFs com uma biblioteca local, desenvolvido com Electron e PDF.js.

## Como executar

É necessário ter o Node.js instalado (versão 20 ou superior).

```bash
npm install
npm start
```

No Windows, se o PowerShell bloquear `npm.ps1`, utilize `npm.cmd install` e `npm.cmd start`.

Na primeira execução, selecione uma pasta contendo PDFs. A biblioteca lista os arquivos diretamente nessa pasta (não em subpastas); use o botão de atualização para detectar alterações. Clique na capa para ler e use as setas para navegar entre as páginas.

Em **Alterar capa**, escolha um JPG/PNG do computador ou informe a URL direta de uma imagem JPG/PNG. As capas personalizadas e a pasta selecionada são armazenadas nos dados locais do aplicativo, sem modificar os PDFs. A primeira página é usada como prévia quando não há capa personalizada.

O progresso de leitura e a última abertura são salvos localmente. Ao abrir um livro novamente, a leitura continua na última página visitada. A biblioteca apresenta primeiro os livros abertos mais recentemente.

Esta é uma versão inicial: ainda não há instalação empacotada, busca no conteúdo ou marcadores. PDFs protegidos por senha não são suportados nesta versão.
