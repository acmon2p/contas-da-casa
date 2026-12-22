// Ponto de entrada: escolhe entre a página de teste e o app de verdade.
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import './style.css';
import { demoData } from './demo';
import { disableFaceId, enableFaceId, faceIdAvailable, faceIdEnabled, verifyFaceId } from './lib/faceid';
import { isValidCode, normalizeCode } from './lib/secret';
import { memorySource } from './lib/source';
import { startApp } from './ui/app';
import { h } from './ui/dom';

const CODE_KEY = 'contas-codigo';
const root = document.getElementById('app')!;
const isDemo = import.meta.env.VITE_DEMO === '1' || new URLSearchParams(location.search).has('teste');

// Guarda o app no aparelho para abrir sem internet (não na página de teste).
if (import.meta.env.PROD && !isDemo && 'serviceWorker' in navigator)
  navigator.serviceWorker.register('./sw.js').catch(() => undefined);

function gate(...children: Node[]): void {
  root.replaceChildren(h('div', { class: 'gate' }, h('h1', null, 'Contas da Casa'), ...children));
}

function codeScreen(message = ''): void {
  const input = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'Cole o código secreto', 'aria-label': 'Código secreto' });
  const msg = h('p', { class: 'small up', role: 'alert' }, message);
  const button = h('button', { class: 'btn', type: 'button' }, 'Entrar');
  const submit = async () => {
    const code = normalizeCode(input.value);
    if (!isValidCode(code)) {
      msg.textContent = 'Esse código não parece certo. Confira se colou ele inteiro.';
      return;
    }
    button.setAttribute('disabled', '');
    msg.textContent = 'Conferindo…';
    const { checkHousehold } = await import('./lib/store');
    const result = await checkHousehold(code);
    button.removeAttribute('disabled');
    if (result.ok) {
      localStorage.setItem(CODE_KEY, code);
      launch(code);
      return;
    }
    msg.textContent =
      result.reason === 'offline'
        ? 'Sem internet. Conecte e tente de novo.'
        : result.reason === 'error'
          ? 'O banco não respondeu. Tente de novo.'
          : 'Código não encontrado. Confira e cole de novo.';
  };
  button.addEventListener('click', submit);
  input.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
  gate(h('p', { class: 'muted' }, 'Cole o código secreto para abrir as contas neste aparelho.'), input, button, msg);
}

async function launch(code: string): Promise<void> {
  if (faceIdEnabled()) {
    const msg = h('p', { class: 'small up', role: 'alert' });
    const unlock = async () => {
      msg.textContent = '';
      if (await verifyFaceId()) return open(code);
      if (!opened) msg.textContent = 'Não foi possível confirmar. Toque para tentar de novo.';
    };
    gate(h('p', { class: 'muted' }, 'Toque em qualquer lugar da tela para abrir com Face ID.'), h('button', { class: 'btn', type: 'button' }, 'Abrir com Face ID'), msg);
    // O iPhone só abre o Face ID depois de um toque: a tela inteira serve de botão.
    root.querySelector('.gate')!.addEventListener('click', () => void unlock());
    // Em alguns iPhones dá para chamar sozinho; se não der, o toque resolve.
    setTimeout(() => {
      void verifyFaceId().then((ok) => {
        if (ok) void open(code);
      });
    }, 300);
    return;
  }
  await open(code);
}

let opened = false;

async function open(code: string): Promise<void> {
  if (opened) return;
  opened = true;
  installAutoLock();
  const { firestoreSource } = await import('./lib/store');
  const available = await faceIdAvailable();
  startApp(root, firestoreSource(code), {
    demo: false,
    code,
    onForgetCode: () => {
      localStorage.removeItem(CODE_KEY);
      disableFaceId();
      location.reload();
    },
    faceId: available
      ? {
          enabled: faceIdEnabled,
          toggle: async () => {
            if (faceIdEnabled()) {
              disableFaceId();
              return false;
            }
            return enableFaceId();
          },
        }
      : null,
  });
}

/** Depois de alguns minutos sem uso (ou fora do app), pede o Face ID de novo. */
const LOCK_AFTER_MS = 5 * 60_000;

function installAutoLock(): void {
  let lastActive = Date.now();
  let lock: HTMLElement | null = null;

  const unlock = async () => {
    if (!lock) return;
    const ok = await verifyFaceId();
    if (ok) {
      lock?.remove();
      lock = null;
      lastActive = Date.now();
    }
  };
  const showLock = () => {
    if (lock || !faceIdEnabled()) return;
    lock = h(
      'div',
      { class: 'lock', role: 'dialog', 'aria-label': 'App bloqueado' },
      h('div', { class: 'gate' },
        h('h1', null, 'Contas da Casa'),
        h('p', { class: 'muted' }, 'Bloqueado depois de alguns minutos sem uso.'),
        h('p', { class: 'muted' }, 'Toque em qualquer lugar da tela para abrir com Face ID.'),
        h('button', { class: 'btn', type: 'button' }, 'Abrir com Face ID'),
      ),
    );
    lock.addEventListener('click', () => void unlock());
    document.body.append(lock);
  };
  const touch = () => {
    if (lock) return;
    if (Date.now() - lastActive >= LOCK_AFTER_MS) {
      showLock();
      setTimeout(() => void unlock(), 300);
    } else lastActive = Date.now();
  };
  for (const ev of ['pointerdown', 'keydown', 'scroll']) document.addEventListener(ev, touch, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') return;
    if (Date.now() - lastActive >= LOCK_AFTER_MS) {
      showLock();
      setTimeout(() => void unlock(), 300);
    }
  });
  // Parado com o app aberto na tela.
  setInterval(() => {
    if (document.visibilityState === 'visible' && Date.now() - lastActive >= LOCK_AFTER_MS) showLock();
  }, 30_000);
}

if (isDemo) {
  const { settings, months } = demoData();
  startApp(root, memorySource(settings, months), { demo: true, faceId: null });
} else {
  const saved = localStorage.getItem(CODE_KEY);
  if (saved && isValidCode(saved)) launch(saved);
  else codeScreen();
}
