# Entrelinhas

Leitor de PDFs com biblioteca local. O aplicativo desktop usa Electron e PDF.js; a primeira versão Android está em [`mobile/`](mobile/README.md).

## Como executar

É necessário ter o Node.js instalado (versão 20 ou superior).

```bash
npm install
npm start
```

No Windows, se o PowerShell bloquear `npm.ps1`, utilize `npm.cmd install` e `npm.cmd start`.

Para desenvolver com reinicialização automática quando os arquivos em `src/` mudarem, execute `npm.cmd run dev` no Windows (ou `npm run dev` em outros sistemas) e mantenha o terminal aberto. O aplicativo é reiniciado, então a tela de leitura atual é fechada; o progresso salvo é preservado. Pressione Ctrl+C no terminal para encerrar.

Na primeira execução, selecione uma pasta contendo PDFs. A biblioteca lista os arquivos diretamente nessa pasta (não em subpastas); use o botão de atualização para detectar alterações. Clique na capa para ler e use as setas **← / →** para mudar de página. O leitor ajusta a folha inteira à área disponível, sem barras de rolagem.

No leitor, abra **Audiobook** para ouvir o texto do PDF com uma voz instalada no sistema. Há controles para reproduzir, pausar, parar, escolher a voz e ajustar a velocidade. A narração avança pelas páginas automaticamente e pode ser iniciada diretamente na ficha do livro pelo botão **Ouvir livro**. PDFs digitalizados sem texto selecionável precisam de OCR, ainda não disponível no aplicativo. A qualidade das vozes depende das vozes instaladas no computador.

Para anotar, selecione um trecho de texto no PDF, clique com o botão direito sobre a seleção e escolha **Adicionar nota**. As notas, com trecho e número da página, aparecem na ficha do livro (acessível ao clicar nele no menu lateral). PDFs digitalizados sem texto selecionável precisam de OCR.

Enquanto um livro estiver aberto, a barra lateral mostra o progresso e as notas daquele livro. Clique em uma nota para ir à página correspondente; os trechos anotados ficam destacados no PDF com um marcador que leva à nota. Use **Ir para página** ou **Ir ao início** para saltar; após o salto, **Voltar à página** aparece logo abaixo da folha do PDF. Ele desaparece ao ser fechado, usado ou quando você vira a página normalmente. A barra lateral também permite voltar à biblioteca; o Audiobook permanece disponível no cabeçalho do leitor.

Os links internos do PDF, inclusive os do índice, levam à página correspondente e mostram o retorno temporário abaixo da folha. Em páginas de sumário sem links, o leitor tenta reconhecer números de página: usa os rótulos do PDF quando presentes; caso contrário, usa o número físico da página. Índices digitalizados sem texto selecionável ou com numeração impressa diferente podem precisar de links no próprio PDF.

Ao clicar na canetinha do trecho destacado, a nota é exibida na íntegra e pode ser removida após confirmação. Na barra lateral, clique com o botão direito sobre uma nota para ver as opções **Ver nota** e **Remover nota**. A ficha do livro também permite abrir as notas.

Em **Arquivo → Configurações** (ou `Ctrl+,` no Windows), há três abas: **Biblioteca** (pasta dos PDFs), **Idioma** (português ou inglês) e **Exibição** (modo de abertura e tema normal/escuro). Na primeira execução, o idioma acompanha o sistema se for português; para outros idiomas, o padrão é inglês. Idioma e tema mudam imediatamente; o modo janela, maximizado ou tela cheia é aplicado na próxima abertura. As preferências são salvas localmente.

Em **Alterar capa**, escolha um JPG/PNG do computador ou informe a URL direta de uma imagem JPG/PNG. As capas personalizadas e a pasta selecionada são armazenadas nos dados locais do aplicativo, sem modificar os PDFs. A primeira página é usada como prévia quando não há capa personalizada.

O progresso de leitura e a última abertura são salvos localmente. Ao abrir um livro novamente, a leitura continua na última página visitada. A biblioteca apresenta primeiro os livros abertos mais recentemente.

Cada abertura do leitor cria uma sessão de leitura. Na ficha do livro, apenas sessões com pelo menos 30 segundos de leitura ativa entram no histórico, agrupado por dia: exibe quantas sessões começaram naquele dia, quantas páginas distintas foram exibidas, o tempo total de leitura e a média por página. Sessões que atravessam a meia-noite pertencem ao dia em que começaram. O relógio conta enquanto a janela de leitura está em primeiro plano; sessões abertas durante uma interrupção inesperada são encerradas no último registro salvo.

Crie categorias pelo botão **+** na barra lateral. No menu de três pontos de cada livro, escolha **Ver detalhes** para abrir a ficha, **Adicionar à categoria** para selecionar uma ou mais categorias ou **Alterar capa** para personalizá-la. No menu lateral, clique em uma categoria para filtrar e mostrar seus títulos logo abaixo; clique em um título para ver a capa ampliada e as informações do livro, sem iniciar a leitura. Na ficha, **Ler livro** abre o PDF. Clique novamente na categoria para voltar a todos os livros. Na barra **Suas categorias** da home, é possível selecionar várias categorias ao mesmo tempo; **Todos os livros** limpa os filtros. Também é possível arrastar um livro para uma categoria na página inicial ou na barra lateral: após a confirmação, ele será movido para essa categoria, substituindo as anteriores. Essas alterações organizam apenas a biblioteca do aplicativo e não movem os arquivos no computador.

Arraste a borda direita do menu lateral para ajustar sua largura (até 40% da janela). A largura escolhida é mantida ao reabrir o aplicativo; a alça também aceita as teclas de seta.

Esta é uma versão inicial: ainda não há instalação empacotada, busca no conteúdo ou marcadores. PDFs protegidos por senha não são suportados nesta versão.
