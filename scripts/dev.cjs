const { spawn } = require('node:child_process');
const { watch } = require('node:fs');
const path = require('node:path');
const electron = require('electron');

const projectRoot = path.join(__dirname, '..');
let child;
let restartTimer;
let restarting = false;
let stopping = false;

function start() {
  if (stopping) return;
  console.log('Iniciando o Entrelinhas...');
  child = spawn(electron, [projectRoot], { cwd: projectRoot, stdio: 'inherit' });
  child.on('error', (error) => console.error('Não foi possível iniciar o aplicativo:', error.message));
  child.on('exit', () => {
    child = null;
    if (restarting && !stopping) {
      restarting = false;
      start();
    } else if (!stopping) {
      console.log('Aplicativo fechado. Aguardando alterações nos arquivos; pressione Ctrl+C para encerrar.');
    }
  });
}

function restart() {
  if (stopping) return;
  console.log('Alteração detectada. Reiniciando o aplicativo...');
  if (child) {
    restarting = true;
    child.kill();
  } else {
    start();
  }
}

const watcher = watch(path.join(projectRoot, 'src'), { recursive: true }, () => {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(restart, 300);
});
watcher.on('error', (error) => console.error('Erro ao observar arquivos:', error.message));

function stop() {
  stopping = true;
  clearTimeout(restartTimer);
  watcher.close();
  if (child) child.kill();
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
start();
