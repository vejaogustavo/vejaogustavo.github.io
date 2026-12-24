/*!
 * Leitura em voz alta — vejaogustavo.github.io
 * Uso: <script src="/assets/js/leitor.js" defer></script> antes de </body>, em todas as páginas.
 * O script cria o botão e o CSS sozinho. Funciona com mouse, teclado (Tab) e toque.
 */
(function () {
  'use strict';
  if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return;
  if (window.__leitorVG) return;
  window.__leitorVG = true;

  var synth = window.speechSynthesis;
  var CHAVE = 'vg-leitor-ativo';
  var SELETORES = 'h1, h2, h3, h4, h5, h6, p, a, button, li, summary, figcaption, label, img, blockquote';
  var IDIOMA = /^pt/i.test(document.documentElement.lang || '') ? document.documentElement.lang : 'pt-BR';

  var ativo = false;
  var lendoTudo = false;
  var tipo = 'mouse';          // 'mouse' | 'teclado' | 'toque'
  var geracao = 0;             // invalida callbacks de falas canceladas
  var ultimo = null;           // último elemento lido
  var ultimoToque = null;      // último link/botão tocado (modo toque)
  var marcado = null;
  var temporizador = null;
  var temporizadorAviso = null;
  var voz = null;
  var painel, botao, botaoPagina, aviso;

  /* ---------- utilidades ---------- */
  function limpar(t) {
    return (t || '').replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim();
  }

  // Lê o texto como está no HTML (sem o efeito de text-transform do CSS) e ignora o que está oculto.
  function textoVisivel(el) {
    var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var partes = [], n, p;
    while ((n = w.nextNode())) {
      p = n.parentElement;
      if (!p || p.closest('script, style, noscript, template, [hidden], [aria-hidden="true"]')) continue;
      if (!p.getClientRects().length) continue;
      if (window.getComputedStyle(p).visibility === 'hidden') continue;
      partes.push(n.nodeValue);
    }
    return limpar(partes.join(' '));
  }

  function textoDo(el) {
    if (el.tagName === 'IMG') return limpar(el.getAttribute('alt') || el.getAttribute('aria-label'));
    return limpar(el.getAttribute('aria-label')) || textoVisivel(el) || limpar(el.getAttribute('title'));
  }

  // <li> que só contém um link/botão com o mesmo texto: o link é que será lido (evita leitura dupla).
  function ehApenasLink(li) {
    if (li.tagName !== 'LI' || li.children.length !== 1) return false;
    var f = li.firstElementChild;
    return f.matches('a, button') && limpar(li.textContent) === limpar(f.textContent);
  }

  /* ---------- voz ---------- */
  function escolherVoz() {
    if (voz) return voz;
    var vs = synth.getVoices() || [];
    var norm = function (v) { return (v.lang || '').replace('_', '-').toLowerCase(); };
    var br = vs.filter(function (v) { return norm(v).indexOf('pt-br') === 0; });
    var pt = vs.filter(function (v) { return norm(v).indexOf('pt') === 0; });
    voz = (br.filter(function (v) { return v.localService; })[0]) || br[0] || pt[0] || null;
    return voz;
  }
  if (synth.addEventListener) synth.addEventListener('voiceschanged', function () { voz = null; });

  function criarFala(texto) {
    var u = new SpeechSynthesisUtterance(texto);
    var v = escolherVoz();
    u.lang = v ? v.lang : IDIOMA;
    if (v) u.voice = v;
    u.rate = 1;
    return u;
  }

  // Divide textos longos em pedaços (evita o corte de fala de alguns navegadores) sem perder nada.
  function partir(t) {
    var frases = t.match(/[^.!?;:]+[.!?;:]*\s*/g) || [t];
    var out = [], atual = '';
    frases.forEach(function (f) {
      if (f.length > 200) {
        if (atual.trim()) { out.push(atual.trim()); atual = ''; }
        var palavras = f.split(' '), bloco = '';
        palavras.forEach(function (w) {
          if ((bloco + ' ' + w).length > 200 && bloco) { out.push(bloco.trim()); bloco = w; } else bloco += ' ' + w;
        });
        if (bloco.trim()) out.push(bloco.trim());
      } else if ((atual + f).length > 200 && atual) {
        out.push(atual.trim()); atual = f;
      } else atual += f;
    });
    if (atual.trim()) out.push(atual.trim());
    return out;
  }

  function falar(texto, aoTerminar) {
    var g = geracao;
    var partes = partir(texto);
    partes.forEach(function (p, i) {
      var u = criarFala(p);
      if (i === partes.length - 1 && aoTerminar) {
        var feito = false;
        var fim = function () { if (feito || g !== geracao) return; feito = true; aoTerminar(); };
        u.onend = fim;
        u.onerror = function (e) { if (!e || (e.error !== 'canceled' && e.error !== 'interrupted')) fim(); };
      }
      synth.speak(u);
    });
  }

  function parar() { geracao++; synth.cancel(); }

  /* ---------- destaque visual ---------- */
  function marcar(el) {
    desmarcar();
    el.classList.add('leitor-em-foco');
    marcado = el;
  }
  function desmarcar() {
    if (marcado) marcado.classList.remove('leitor-em-foco');
    document.querySelectorAll('.leitor-em-foco').forEach(function (x) { x.classList.remove('leitor-em-foco'); });
    marcado = null;
  }

  /* ---------- leitura por elemento (mouse, Tab, toque) ---------- */
  function anunciar(el, imediato) {
    if (!ativo || lendoTudo || !el || el === botao || painel.contains(el) && el !== botaoPagina) return;
    if (ehApenasLink(el)) return;
    var texto = textoDo(el);
    if (!texto || (el === ultimo && !imediato)) return;
    ultimo = el;
    marcar(el);
    parar();
    falar(texto);
  }

  function mostrarAviso(msg) {
    aviso.textContent = msg;
    aviso.hidden = false;
    clearTimeout(temporizadorAviso);
    temporizadorAviso = setTimeout(function () { aviso.hidden = true; }, 4500);
  }

  /* ---------- leitura da página inteira ---------- */
  // Há algum bloco de texto visível dentro do elemento? (legendas ocultas, que só abrem na foto ampliada, não contam)
  function temFilhoVisivel(el, blocos) {
    var filhos = el.querySelectorAll(blocos);
    for (var i = 0; i < filhos.length; i++) {
      if (!filhos[i].closest('[hidden], [aria-hidden="true"]') && filhos[i].getClientRects().length) return true;
    }
    return false;
  }

  function elementosDaPagina() {
    var raiz = document.querySelector('main') || document.getElementById('conteudo') || document.body;
    var blocos = 'h1, h2, h3, h4, h5, h6, p, li, figcaption, summary, blockquote, dt, dd';
    var lista = [];
    raiz.querySelectorAll(blocos + ', img, a, button').forEach(function (el) {
      if (painel.contains(el)) return;
      if (el.closest('nav, footer, [aria-hidden="true"], [hidden]')) return;
      if (!el.getClientRects().length) return;
      var tag = el.tagName;
      if (tag === 'IMG') { if (!limpar(el.getAttribute('alt'))) return; lista.push(el); return; }
      if (tag === 'A' || tag === 'BUTTON') {          // só links/botões soltos (os de dentro de parágrafos já são lidos)
        if (el.closest('p, li, h1, h2, h3, h4, h5, h6, figcaption, summary, blockquote, dt, dd')) return;
        if (el.matches('a[href^="#"]') && /pular/i.test(el.textContent)) return;
        lista.push(el); return;
      }
      if (temFilhoVisivel(el, blocos)) return; // lê os filhos (os ocultos, como as legendas da galeria, não contam)
      lista.push(el);
    });
    return lista;
  }

  var fila = [], indice = 0;
  function proximo() {
    if (!lendoTudo) return;
    if (indice >= fila.length) { pararTudo(); mostrarAviso('Fim da página.'); return; }
    var el = fila[indice++];
    var t = textoDo(el);
    if (!t) { proximo(); return; }
    marcar(el);
    var reduz = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    try { el.scrollIntoView({ block: 'center', behavior: reduz ? 'auto' : 'smooth' }); } catch (e) {}
    falar(t, proximo);
  }
  function lerTudo() {
    parar();
    fila = elementosDaPagina();
    if (!fila.length) { mostrarAviso('Não encontrei texto para ler nesta página.'); return; }
    lendoTudo = true; indice = 0;
    atualizarPainel();
    proximo();
  }
  function pararTudo() {
    lendoTudo = false;
    parar();
    desmarcar();
    atualizarPainel();
  }

  /* ---------- liga / desliga ---------- */
  function guardar(v) { try { sessionStorage.setItem(CHAVE, v ? '1' : '0'); } catch (e) {} }

  function atualizarPainel() {
    botao.setAttribute('aria-pressed', String(ativo));
    botaoPagina.hidden = !ativo;
    botaoPagina.textContent = lendoTudo ? 'Parar a leitura' : 'Ler a página toda';
  }

  function definirAtivo(v, comFala) {
    ativo = v;
    guardar(v);
    ultimo = null; ultimoToque = null;
    if (!v) { pararTudo(); }
    atualizarPainel();
    if (v && comFala) {
      parar();
      falar(tipo === 'toque'
        ? 'Leitura ativada. Toque em um texto para ouvir. Em links e botões, toque de novo para abrir. Para ouvir a página inteira, use o botão Ler a página toda.'
        : 'Leitura ativada. Passe o mouse sobre um texto ou navegue com a tecla Tab. Pressione Esc para parar. O botão Ler a página toda lê tudo em sequência.');
    }
  }

  /* ---------- interface ---------- */
  function criarInterface() {
    var legado = document.getElementById('leitor-acessibilidade');   // botão da versão antiga (home)
    if (legado) legado.remove();

    var css = document.createElement('style');
    css.textContent =
      '#leitor-painel{position:fixed;right:max(1rem,env(safe-area-inset-right));bottom:max(1rem,env(safe-area-inset-bottom));z-index:10000;display:flex;flex-direction:column;align-items:flex-end;gap:.5rem;max-width:calc(100vw - 2rem);font-family:inherit}' +
      '#leitor-painel .leitor-btn{font:inherit;font-weight:700;font-size:1rem;line-height:1.2;padding:.8rem 1rem;border:2px solid #111;border-radius:.65rem;background:#ffcf32;color:#111;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.25);max-width:100%}' +
      '#leitor-painel .leitor-btn:hover{filter:brightness(.95)}' +
      '#leitor-painel .leitor-btn:focus-visible{outline:3px solid #005fcc;outline-offset:3px}' +
      '#leitor-painel .leitor-btn[aria-pressed="true"]{background:#111;color:#ffcf32;border-color:#ffcf32;box-shadow:0 0 0 2px #111,0 2px 8px rgba(0,0,0,.35)}' +
      '#leitor-painel .leitor-btn[aria-pressed="true"]::before{content:"\\2713\\00a0";content:"\\2713\\00a0" / ""}' +
      '#leitor-painel .leitor-btn[hidden],#leitor-painel .leitor-aviso[hidden]{display:none}' +
      '#leitor-painel .leitor-aviso{background:#111;color:#fff;font-size:.9rem;line-height:1.3;padding:.55rem .8rem;border-radius:.5rem;max-width:18rem}' +
      '.leitor-em-foco{outline:3px solid #005fcc !important;outline-offset:3px}' +
      '@media (max-width:480px){#leitor-painel{right:.75rem;bottom:.75rem}#leitor-painel .leitor-btn{font-size:.9rem}}' +
      '@media print{#leitor-painel{display:none}}';
    document.head.appendChild(css);

    painel = document.createElement('div');
    painel.id = 'leitor-painel';
    painel.setAttribute('role', 'group');
    painel.setAttribute('aria-label', 'Leitura em voz alta');

    aviso = document.createElement('div');
    aviso.className = 'leitor-aviso';
    aviso.setAttribute('role', 'status');
    aviso.setAttribute('aria-live', 'polite');
    aviso.hidden = true;

    botaoPagina = document.createElement('button');
    botaoPagina.type = 'button';
    botaoPagina.className = 'leitor-btn';
    botaoPagina.id = 'leitor-pagina';
    botaoPagina.textContent = 'Ler a página toda';
    botaoPagina.hidden = true;

    botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'leitor-btn';
    botao.id = 'leitor-botao';
    botao.textContent = 'Leitura em voz alta';        // rótulo fixo: o estado vai só em aria-pressed
    botao.setAttribute('aria-pressed', 'false');

    painel.appendChild(aviso);
    painel.appendChild(botaoPagina);
    painel.appendChild(botao);
    document.body.appendChild(painel);

    botao.addEventListener('click', function () { definirAtivo(!ativo, true); });
    botaoPagina.addEventListener('click', function () { if (lendoTudo) pararTudo(); else lerTudo(); });
  }

  /* ---------- eventos ---------- */
  function ligarEventos() {
    // tipo de interação: define se vale "passar o mouse" ou o modo toque
    document.addEventListener('pointerdown', function (e) {
      tipo = (e.pointerType === 'touch' || e.pointerType === 'pen') ? 'toque' : 'mouse';
    }, true);
    document.addEventListener('keydown', function (e) {
      tipo = 'teclado';
      if (e.key === 'Escape' && ativo) pararTudo();
    }, true);

    document.addEventListener('mouseover', function (e) {
      if (!ativo || lendoTudo || tipo === 'toque' || !(e.target instanceof Element)) return;
      var el = e.target.closest(SELETORES);
      if (!el || (e.relatedTarget instanceof Node && el.contains(e.relatedTarget))) return;
      clearTimeout(temporizador);
      temporizador = setTimeout(function () { anunciar(el, false); }, 130);   // evita ler tudo ao varrer o mouse
    });

    document.addEventListener('focusin', function (e) {
      if (e.target instanceof Element) anunciar(e.target.closest(SELETORES), false);
    });

    // Modo toque: 1º toque lê; 2º toque no mesmo link/botão abre.
    document.addEventListener('click', function (e) {
      if (!ativo || lendoTudo || tipo !== 'toque' || !(e.target instanceof Element)) return;
      if (painel.contains(e.target)) return;
      var el = e.target.closest(SELETORES);
      if (!el) return;
      var inter = el.closest('a, button, summary, label, [role="button"]');
      if (inter) {
        if (inter !== ultimoToque) {
          e.preventDefault(); e.stopPropagation();
          ultimoToque = inter;
          ultimo = null;
          anunciar(inter, true);
          mostrarAviso('Toque de novo para abrir.');
        } else {
          ultimoToque = null;      // segundo toque: deixa abrir
        }
      } else {
        ultimoToque = null;
        anunciar(el, true);
      }
    }, true);

    window.addEventListener('pagehide', function () { synth.cancel(); });
  }

  function iniciar() {
    criarInterface();
    ligarEventos();
    try { if (sessionStorage.getItem(CHAVE) === '1') definirAtivo(true, false); } catch (e) {}
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
