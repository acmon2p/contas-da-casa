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
      if (await verifyFaceId()) return open(code);
      msg.textContent = 'Não foi possível confirmar. Tente de novo.';
    };
    gate(h('p', { class: 'muted' }, 'Se o Face ID não aparecer sozinho, toque no botão.'), h('button', { class: 'btn', type: 'button', onclick: unlock }, 'Abrir com Face ID'), msg);
    // Chama o Face ID sozinho ao abrir (iPhone com iOS 17.4 ou mais novo permite).
    setTimeout(() => {
      void verifyFaceId().then((ok) => { if (ok) void open(code); });
    }, 300);
    return;
  }
  await open(code);
}

async function open(code: string): Promise<void> {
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

if (isDemo) {
  const { settings, months } = demoData();
  startApp(root, memorySource(settings, months), { demo: true, faceId: null });
} else {
  const saved = localStorage.getItem(CODE_KEY);
  if (saved && isValidCode(saved)) launch(saved);
  else codeScreen();
}
