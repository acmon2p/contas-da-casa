// Ponto de entrada. As telas serão feitas depois da escolha do visual.
import { isValidCode, normalizeCode } from './lib/secret';

const CODE_KEY = 'contas-codigo';
const root = document.getElementById('app')!;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = text; // texto nunca vira código na tela
  return node;
}

function renderCodeScreen(): void {
  root.replaceChildren();
  const title = el('h1', 'Contas da Casa');
  const input = el('input');
  input.autocomplete = 'off';
  input.placeholder = 'Cole o código';
  const button = el('button', 'Entrar');
  const message = el('p');
  button.addEventListener('click', () => {
    const code = normalizeCode(input.value);
    if (!isValidCode(code)) {
      message.textContent = 'Código inválido.';
      return;
    }
    localStorage.setItem(CODE_KEY, code);
    message.textContent = 'Código guardado neste aparelho.';
  });
  const footer = el('small', `Versão ${__BUILD_DATE__}`);
  root.append(title, input, button, message, footer);
}

renderCodeScreen();
