"use strict";
window.MathJax = {
  loader: {load: []},
  tex: {
    packages: ['base', 'ams', 'newcommand', 'configmacros'],
    inlineMath: [['$', '$'], ['\\(', '\\)']],
    displayMath: [['$$', '$$'], ['\\[', '\\]']],
    // Presentation definitions from snippets' code/preambles/mathpreamble.tex.
    // Keep their meanings (notably \li = i); never rewrite retained sources.
    // \gentime uses the LaTeX-only ClockLogo font and remains unsupported.
    macros: {
      eps: '\\varepsilon', wt: '\\widetilde', wh: '\\widehat', wb: '\\overline',
      bb: '\\mathbb', scr: '\\mathscr',
      RR: '\\mathbb R', ZZ: '\\mathbb Z', QQ: '\\mathbb Q', CC: '\\mathbb C',
      TT: '\\mathbb T', NN: '\\mathbb N', PP: '\\mathbb P', LL: '\\mathbb L',
      II: '\\mathbb I', CP: '\\mathbb{CP}',
      del: '\\nabla', pp: '\\mathbf{m}', into: '\\hookrightarrow', emprod: 'm',
      tensor: '\\otimes', Re: '\\text{Re}', Im: '\\text{Im}',
      CF: 'CF^\\bullet', HF: 'HF^\\bullet', SH: 'SH^\\bullet',
      core: '\\mathfrak{c}', cocore: '\\mathfrak{u}', stp: '\\mathfrak{f}',
      li: 'i', ot: '\\leftarrow', Spinc: '\\text{Spin}^c', ev: 'ev', st: '\\;:\\;',
      OP: '\\mathcal O_{\\mathbb P^1}', OPP: '\\mathcal O_{\\mathbb P\\times \\mathbb P}',
      q: 'm', HeF: '\\widehat{CF}^\\bullet', HHeF: '\\widehat{HF}^\\bullet', p: '\\eta',
      id: '\\operatorname{id}', cone: '\\operatorname{cone}', dg: '\\operatorname{dg}',
      Hom: '\\operatorname{Hom}', Log: '\\operatorname{Log}', Conn: '\\operatorname{Conn}',
      Sym: '\\operatorname{Sym}', Flux: '\\operatorname{Flux}', Crit: '\\operatorname{Crit}',
      ind: '\\operatorname{ind}', codim: '\\operatorname{codim}', sgn: '\\operatorname{sgn}',
      Ext: '\\operatorname{Ext}', TropB: '\\operatorname{TropB}', weight: '\\operatorname{wt}',
      trop: '\\operatorname{trop}',
      Span: '\\operatorname{span}', Coh: '\\operatorname{Coh}', Pic: '\\operatorname{Pic}',
      Fuk: '\\operatorname{Fuk}', str: '\\operatorname{star}', Ob: '\\operatorname{Ob}',
      CritVal: '\\operatorname{CritV}', Sing: '\\operatorname{Sing}', FS: '\\operatorname{FS}',
      Vect: '\\operatorname{Vect}', grad: '\\operatorname{grad}', Supp: '\\operatorname{Supp}',
      Bl: '\\operatorname{Bl}', Spec: '\\operatorname{Spec}', Tw: '\\operatorname{Tw}',
      Int: '\\operatorname{Int}', Arg: '\\operatorname{\\mathbf{M}}',
    },
    processEnvironments: false,
    maxBuffer: 10000, maxMacros: 1000,
  },
  svg: {fontCache: 'local'},
  options: {enableMenu: false},
  startup: {typeset: false},
};
