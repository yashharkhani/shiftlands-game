export const CSS = `
.sl{--ink:#fff6ea;--dim:rgba(255,246,234,.64);--faint:rgba(255,246,234,.22);--hot:#ff6a2a;--done:#8fe0c4;--bg:#1a120c;--glass:rgba(22,14,9,.8);
  --sans:system-ui,-apple-system,"Segoe UI",sans-serif;--mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;
  position:absolute;inset:0;overflow:hidden;pointer-events:none;color:var(--ink);font:11px/1.4 var(--mono);letter-spacing:.1em;text-transform:uppercase;
  user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;z-index:20}
.sl *{box-sizing:border-box}
.sl .ic{width:1.6em;height:1.6em;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;flex:none}
.sl button{font:inherit;letter-spacing:inherit;text-transform:inherit;color:var(--ink);background:none;border:1px solid rgba(255,246,234,.34);border-radius:999px;padding:8px 15px;cursor:pointer;pointer-events:auto;
  transition:background .2s,border-color .2s,color .2s,opacity .2s;display:inline-flex;align-items:center;gap:8px;justify-content:center}
.sl button:hover{background:rgba(255,246,234,.12);border-color:var(--ink)}
.sl button:focus-visible,.sl input:focus-visible{outline:2px solid var(--hot);outline-offset:3px}
.sl button:disabled{opacity:.4;cursor:default}
.sl button.go{background:var(--ink);border-color:var(--ink);color:#1a0c04}.sl button.go:hover{background:#fff}
.sl button.hot{background:var(--hot);border-color:var(--hot);color:#1a0c04}.sl button.hot:hover{background:#ff7f45}
.sl kbd{font:inherit;border:1px solid rgba(255,246,234,.4);border-radius:4px;padding:0 6px;color:inherit}
.sl .lbl{color:var(--dim);font-size:10px;letter-spacing:.16em}
.sl .scr{position:absolute;inset:0;display:none}
.sl .scr.on{display:block}
.sl .glass{background:var(--glass);border-left:2px solid var(--hot);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:0 8px 30px rgba(10,5,2,.35)}
.sl .num{font-family:var(--sans);font-weight:200;letter-spacing:-.02em;font-variant-numeric:tabular-nums;text-transform:none}
.sl .txt{font-family:var(--sans);text-transform:none;letter-spacing:.005em}
.sl .scrim{position:absolute;inset:0;pointer-events:none}

/* loading */
#sl-loading{background:var(--bg);pointer-events:auto}
#sl-loading .c{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(420px,80vw)}
#sl-loading h1{font:200 clamp(44px,9vw,76px)/1 var(--sans);letter-spacing:.02em;margin:0 0 22px;text-transform:none}
#sl-loading .bar{height:2px;background:var(--faint);position:relative;overflow:hidden}
#sl-loading .bar i{position:absolute;inset:0 auto 0 0;width:0;background:var(--hot);box-shadow:0 0 12px var(--hot)}
#sl-loading p{margin:12px 0 0;color:var(--dim);min-height:1.4em}

/* title */
#sl-title .scrim{background:linear-gradient(90deg,rgba(26,18,12,.94) 0,rgba(26,18,12,.8) 28%,rgba(26,18,12,.25) 52%,transparent 66%),linear-gradient(0deg,rgba(26,18,12,.6),transparent 28%)}
#sl-title .art{position:absolute;inset:0;background:center/cover no-repeat;opacity:0;transition:opacity 1.2s}
#sl-title .art.on{opacity:.96}
#sl-title .col{position:absolute;left:clamp(24px,5vw,72px);top:0;bottom:0;width:min(440px,calc(100vw - 48px));display:flex;flex-direction:column;justify-content:center;gap:0;pointer-events:none}
#sl-title .eyebrow{color:var(--hot);margin-bottom:14px}
#sl-title h1{font:200 clamp(54px,9.4vw,124px)/.9 var(--sans);letter-spacing:-.035em;margin:0 0 6px -.04em;text-transform:none}
#sl-title .tag{color:var(--dim);margin:18px 0 34px;max-width:360px;line-height:1.7}
.sl .menu{display:flex;flex-direction:column;border-top:1px solid var(--faint);pointer-events:auto}
.sl .menu>button{border:0;border-bottom:1px solid var(--faint);border-radius:0;justify-content:flex-start;padding:13px 4px;font:400 13px var(--mono);letter-spacing:.18em;position:relative;width:100%;text-align:left}
.sl .menu>button .ic{width:1.3em;height:1.3em;opacity:.7}
.sl .menu>button::after{content:"";margin-left:auto;width:0;height:2px;background:var(--hot);transition:width .25s}
.sl .menu>button:hover,.sl .menu>button:focus-visible{background:linear-gradient(90deg,rgba(255,106,42,.14),transparent);outline:0}
.sl .menu>button:hover::after,.sl .menu>button:focus-visible::after{width:28px}
.sl .menu>button small{color:var(--dim);letter-spacing:.1em;margin-left:8px;font-size:10px}
.sl .menu>button.sub{color:var(--dim)}
#sl-title .ctl{margin-top:30px;padding:14px 16px;pointer-events:none}
.sl .ctl{display:grid;grid-template-columns:auto 1fr;gap:6px 18px;font-size:10px}
.sl .ctl b{font-weight:400;color:var(--ink)}.sl .ctl span{color:var(--dim)}
#sl-title .ver{position:absolute;right:clamp(24px,3vw,40px);bottom:20px;color:var(--faint)}
.sl .panel{display:flex;flex-direction:column;gap:14px;pointer-events:auto}
.sl .panel h2{font:200 34px/1 var(--sans);margin:0;letter-spacing:-.01em;text-transform:none}
.sl .panel p{margin:0;color:var(--dim);font:13px/1.45 var(--sans);text-transform:none;letter-spacing:0}
.sl .panel .row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.sl .seed{display:flex;flex-direction:column;gap:6px}
.sl input{font:400 20px var(--mono);letter-spacing:.14em;color:var(--ink);background:rgba(255,246,234,.06);border:1px solid rgba(255,246,234,.34);border-radius:8px;padding:10px 12px;width:100%;pointer-events:auto;text-transform:none}
.sl .warn{color:var(--hot)!important}
.sl .set{display:flex;flex-direction:column;border-top:1px solid var(--faint)}
.sl .set .r{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 0;border-bottom:1px solid var(--faint);flex-wrap:wrap}
.sl .seg{display:inline-flex;gap:6px}
.sl .seg button{padding:6px 12px;font-size:10px}
.sl .seg button[aria-pressed=true]{background:var(--hot);border-color:var(--hot);color:#1a0c04}

/* pause */
#sl-pause{pointer-events:auto}
#sl-pause .scrim{background:radial-gradient(ellipse at 50% 50%,rgba(26,18,12,.82),rgba(26,18,12,.6))}
#sl-pause .col{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(380px,calc(100vw - 40px))}
#sl-pause h1{font:200 52px/1 var(--sans);margin:0 0 26px;text-transform:none;letter-spacing:-.02em}
#sl-pause .col>.view>.lbl{margin-bottom:10px;display:block}

/* garage */
#sl-garage{pointer-events:none}
#sl-garage .scrim{background:linear-gradient(0deg,rgba(26,18,12,.92) 0,rgba(26,18,12,.7) 34%,transparent 52%),linear-gradient(180deg,rgba(26,18,12,.7),transparent 22%)}
#sl-garage .top{position:absolute;left:clamp(16px,3vw,40px);right:clamp(16px,3vw,40px);top:22px;display:flex;align-items:center;gap:22px}
#sl-garage .top h1{font:200 30px/1 var(--sans);margin:0;text-transform:none;letter-spacing:-.01em}
#sl-garage .tabs{display:flex;gap:6px;margin:0 auto 0 8px}
#sl-garage .tabs button{padding:8px 14px}
#sl-garage .tabs button[aria-selected=true]{background:var(--ink);color:#1a0c04;border-color:var(--ink)}
#sl-garage .tabs kbd{border-color:currentColor;opacity:.6;font-size:9px;padding:0 4px}
#sl-garage .wallet{text-align:right;line-height:1.2}
#sl-garage .wallet b{display:block;font:200 26px var(--sans);text-transform:none;letter-spacing:-.01em}
#sl-garage .bottom{position:absolute;left:clamp(16px,3vw,40px);right:clamp(16px,3vw,40px);bottom:22px;display:flex;flex-direction:column;gap:14px}
#sl-garage .act{display:flex;align-items:center;gap:14px;flex-wrap:wrap;min-height:40px}
#sl-garage .act .nm{font:200 34px/1 var(--sans);letter-spacing:-.02em;text-transform:none;margin-right:6px}
#sl-garage .act .msg{color:var(--dim)}
#sl-garage .act .msg.bad{color:var(--hot)}
#sl-garage .cards{display:flex;gap:12px;overflow-x:auto;padding:4px 2px 8px;scroll-snap-type:x proximity;pointer-events:auto;scrollbar-width:thin;scrollbar-color:var(--faint) transparent}
.sl .vc{flex:0 0 218px;scroll-snap-align:start;display:flex;flex-direction:column;align-items:stretch;gap:9px;text-align:left;border-radius:6px;padding:13px 14px;background:rgba(22,14,9,.7);border:1px solid rgba(255,246,234,.18);position:relative;white-space:normal}
.sl .vc:hover{background:rgba(40,26,17,.85)}
.sl .vc[aria-pressed=true]{border-color:var(--hot);background:rgba(50,28,16,.85);box-shadow:inset 0 2px 0 var(--hot)}
.sl .vc .n{font:600 15px var(--sans);text-transform:none;letter-spacing:0;display:flex;justify-content:space-between;gap:6px;width:100%}
.sl .vc .b{font:12px/1.35 var(--sans);text-transform:none;letter-spacing:0;color:var(--dim);min-height:2.7em}
.sl .vc .st{display:grid;grid-template-columns:30px 1fr;gap:5px 8px;align-items:center;font-size:9px;color:var(--dim);width:100%}
.sl .vc .st i{display:block;height:3px;background:var(--faint);position:relative}
.sl .vc .st i b{position:absolute;inset:0 auto 0 0;background:var(--ink)}
.sl .vc[aria-pressed=true] .st i b{background:var(--hot)}
.sl .vc .pr{display:flex;align-items:center;gap:6px;color:var(--ink);width:100%;font-size:10px;margin-top:2px}
.sl .vc .pr.own{color:var(--done)}
.sl .vc .sh{font:10px/1.3 var(--mono);color:var(--ink);opacity:.85;min-height:2.6em}
.sl .vc.locked{background:rgba(14,9,6,.8);border-style:dashed}
.sl .vc.locked .n,.sl .vc.locked .b,.sl .vc.locked .st,.sl .vc.locked .sh{opacity:.5}
.sl .vc .pr{padding:5px 9px;border-radius:999px;border:1px solid var(--faint);width:auto;align-self:flex-start}
.sl .vc .pr.buy{background:var(--hot);border-color:var(--hot);color:#1a0c04;font-weight:700}
.sl .vc .pr.poor{border-color:var(--hot);color:var(--hot)}
.sl .vc .pr.poor small{color:var(--dim);margin-left:6px}
.sl .vc .pr.lock{color:var(--ink);background:rgba(255,246,234,.1);border-color:var(--dim)}
.sl .vc .pr.own{border-color:var(--done)}
.sl button.lockbtn{border-style:dashed;color:var(--dim)}
.sl .vc .pr .ic{width:1.3em;height:1.3em}
.sl .vc .eq{margin-left:auto;color:#1a0c04;background:var(--done);border-radius:999px;padding:1px 8px;font-size:9px}

/* hud */
#sl-play{pointer-events:none}
.sl .hud{position:absolute;pointer-events:none;text-shadow:0 1px 10px rgba(30,12,4,.6)}
#sl-play::before{content:"";position:absolute;inset:0 0 auto 0;height:20vh;background:linear-gradient(rgba(26,12,4,.4),transparent)}
#sl-play::after{content:"";position:absolute;inset:auto 0 0 0;height:30vh;background:linear-gradient(transparent,rgba(26,12,4,.5))}
#h-mission,#h-offer{left:28px;top:24px;width:min(350px,calc(100vw - 56px));padding:14px 16px 14px 16px;z-index:2}
#h-mission .k,#h-offer .k{display:flex;align-items:center;gap:8px;color:var(--hot)}
#h-mission .t,#h-offer .t{font:600 19px/1.2 var(--sans);text-transform:none;letter-spacing:0;margin:5px 0 4px}
#h-mission .o{font:14px/1.35 var(--sans);text-transform:none;letter-spacing:0;color:var(--dim);margin-bottom:10px}
#h-mission .r{display:flex;align-items:flex-end;justify-content:space-between;gap:12px}
#h-mission .clock{font-size:46px;line-height:.9}
#h-mission .clock.low{color:var(--hot);animation:pulse .8s infinite}
#h-mission .clock.free{color:var(--dim);font-size:30px}
#h-mission .cp{text-align:right}
#h-mission .pips{display:flex;gap:3px;justify-content:flex-end;margin-top:6px}
#h-mission .pips i{width:14px;height:3px;background:var(--faint)}
#h-mission .pips i.d{background:var(--done)}
#h-offer .brief{font:13px/1.4 var(--sans);text-transform:none;letter-spacing:0;color:var(--dim);margin:0 0 10px}
#h-offer .meta{display:grid;grid-template-columns:repeat(4,auto);gap:4px 14px;justify-content:start;margin-bottom:12px}
#h-offer .meta span{display:block;color:var(--dim);font-size:9px}
#h-offer .meta b{font:500 13px var(--sans);text-transform:none;letter-spacing:0}
#h-offer button{pointer-events:auto}
#h-stats{right:28px;top:22px;text-align:right;z-index:2}
#h-stats .cash{font-size:36px;line-height:1}
#h-stats .cash.up{animation:flash .7s}
#h-stats .cash.dn{animation:flashdn .9s}
#h-stats .lv{display:flex;align-items:center;gap:10px;justify-content:flex-end;margin-top:8px}
#h-stats .bar{width:150px;height:3px;background:var(--faint);position:relative}
#h-stats .bar i{position:absolute;inset:0 auto 0 0;background:var(--hot);width:0;box-shadow:0 0 8px var(--hot);transition:width .5s}
#h-stats .fps{color:var(--faint);margin-top:8px;font-size:9px}
#h-stats .wanted{margin-top:10px}
#h-stats .stars{display:flex;gap:3px;justify-content:flex-end}
#h-stats .stars svg{width:20px;height:20px;fill:rgba(255,246,234,.12);stroke:rgba(255,246,234,.45);stroke-width:1.2}
#h-stats .stars svg.on{fill:#fff6ea;stroke:#fff6ea;filter:drop-shadow(0 0 5px rgba(255,246,234,.55))}
#h-stats .wanted.lost .stars svg.on{animation:pulse .7s infinite}
#h-stats .bust{display:flex;align-items:center;gap:8px;justify-content:flex-end;margin-top:6px;color:#ff5a4a}
#h-stats .bb{width:110px;height:3px;background:var(--faint);position:relative}
#h-stats .bb i{position:absolute;inset:0 auto 0 0;width:0;background:#ff3b30;box-shadow:0 0 8px #ff3b30}
#h-busted{left:0;right:0;top:34vh;text-align:center;z-index:4;opacity:0;transform:scale(1.15);transition:opacity .35s,transform .5s cubic-bezier(.2,.9,.2,1);pointer-events:none}
#h-busted.on{opacity:1;transform:none}
#h-busted b{display:block;font:800 clamp(56px,11vw,128px)/1 var(--sans);letter-spacing:.06em;text-transform:uppercase;color:#fff6ea;text-shadow:0 0 30px rgba(255,59,48,.75),0 0 60px rgba(59,107,255,.5)}
#h-busted .lbl{display:inline-block;margin-top:14px;padding:6px 12px;background:var(--glass);font-size:13px}
.sl .toast.wnt .ic{color:#ff5a4a}
.sl .toast.dmg .ic{color:#ff5a4a}
#h-speed{left:28px;bottom:28px;z-index:2}
#h-speed .v{font-size:84px;line-height:.85}
#h-speed .u{color:var(--dim);margin-left:8px;font-size:11px}
#h-speed .f{display:flex;align-items:center;gap:8px;margin:8px 0 12px;color:var(--dim)}
#h-speed .f b{font-weight:400;color:var(--ink)}
#h-speed .hp{width:132px;height:5px;margin:0 0 12px;background:rgba(255,246,234,.14);border-radius:3px;overflow:hidden}
#h-speed .hp i{display:block;height:100%;width:100%;border-radius:3px;transition:width .3s}
#h-speed .hp.low i{animation:hplow 0.8s infinite alternate}
@keyframes hplow{to{opacity:.35}}
.sl .fk{display:flex;gap:7px;pointer-events:auto}
.sl .fk button{flex-direction:column;gap:2px;padding:7px 0;width:54px;border-radius:8px;background:rgba(22,14,9,.5);font-size:9px}
.sl .fk button .ic{width:22px;height:22px}
.sl .fk button.on{background:var(--hot);border-color:var(--hot);color:#1a0c04;box-shadow:0 0 18px rgba(255,106,42,.45)}
.sl .fk button.off{opacity:.32}
#h-map{right:28px;bottom:62px;width:200px;height:200px;border-radius:50%;box-shadow:0 0 0 2px rgba(255,246,234,.5),0 0 0 6px rgba(22,14,9,.5),0 10px 30px rgba(10,5,2,.5);background:#241912;z-index:2}
#h-map canvas{width:100%;height:100%;display:block;border-radius:50%}
#h-place{right:28px;bottom:26px;width:200px;text-align:center;z-index:2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:11px}
#h-place span{color:var(--dim);margin-right:6px}
#h-center{left:0;right:0;top:0;bottom:0;display:flex;flex-direction:column;align-items:center;z-index:3}
#h-toasts{margin-top:15vh;display:flex;flex-direction:column;align-items:center;gap:8px;min-height:20px}
.sl .toast{display:flex;align-items:center;gap:12px;padding:10px 18px 10px 14px;background:var(--glass);border-left:2px solid var(--hot);backdrop-filter:blur(10px);max-width:min(480px,calc(100vw - 32px))}
.sl .toast .ic{color:var(--hot);width:22px;height:22px}
.sl .toast .a{font:600 15px var(--sans);text-transform:none;letter-spacing:0}
.sl .toast .s{color:var(--dim);font-size:10px;display:block}
.sl .toast.lvl{padding:16px 30px;border-left:0;border-top:2px solid var(--hot);flex-direction:column;gap:0;text-align:center}
.sl .toast.lvl .a{font:200 52px/1 var(--sans)}
.sl .toast.disc{border-left-color:var(--done)}.sl .toast.disc .ic{color:var(--done)}
#h-wrong{position:absolute;top:26px;left:50%;transform:translateX(-50%);padding:8px 16px;border:1px solid var(--hot);border-radius:999px;background:rgba(22,14,9,.78);display:none;align-items:center;gap:10px;white-space:nowrap;z-index:2}
#h-wrong .ic{color:var(--hot)}
#h-result{background:rgba(22,14,9,.93)!important;position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(400px,calc(100vw - 32px));padding:22px 24px;display:none;pointer-events:auto;z-index:4}
#h-result .k{color:var(--done)}#h-result.fail .k{color:var(--hot)}
#h-result .t{font:200 36px/1.05 var(--sans);text-transform:none;letter-spacing:-.02em;margin:6px 0 4px}
#h-result .why{font:14px var(--sans);color:var(--dim);text-transform:none;letter-spacing:0;margin-bottom:12px}
#h-result .stars{display:flex;gap:6px;margin:6px 0 16px}
#h-result .stars svg{width:34px;height:34px;fill:none;stroke:var(--faint);stroke-width:1.5;stroke-linejoin:round;transform-origin:center}
#h-result .stars svg.on{fill:var(--hot);stroke:var(--hot);filter:drop-shadow(0 0 8px rgba(255,106,42,.6))}
#h-result .g{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;border-top:1px solid var(--faint);padding-top:14px;margin-bottom:18px}
#h-result .g b{display:block;font:200 28px var(--sans);letter-spacing:-.01em;text-transform:none;font-variant-numeric:tabular-nums}
#h-tip{position:absolute;left:0;right:0;margin:0 auto;width:fit-content;max-width:calc(100vw - 16px);bottom:40px;display:none;align-items:center;gap:12px;padding:10px 18px;border-radius:999px;background:rgba(22,14,9,.82);border:1px solid rgba(255,246,234,.3);white-space:nowrap;z-index:2;pointer-events:none}
#h-tip .n{color:var(--hot)}
#h-tip .tick{width:16px;height:16px;border-radius:50%;border:1px solid var(--faint);display:flex;align-items:center;justify-content:center}
#h-tip.done .tick{background:var(--done);border-color:var(--done);color:#10261e}
#h-tip.done .tick .ic{width:11px;height:11px;stroke-width:3}
#h-tip .tick .ic{display:none}#h-tip.done .tick .ic{display:block}
#h-tip button{padding:2px 8px;font-size:9px;border-color:var(--faint);color:var(--dim);pointer-events:auto}
.sl.touch kbd{display:none}
@keyframes pulse{50%{opacity:.45}}
@keyframes flash{0%{color:var(--done)}100%{color:var(--ink)}}
@keyframes flashdn{0%,30%{color:#ff5a4a}100%{color:var(--ink)}}

/* round 6: people, cargo, radio, result story, journal */
.sl .av{width:34px;height:34px;border-radius:50%;flex:none;display:inline-flex;align-items:center;justify-content:center;font:700 12px/1 var(--sans);letter-spacing:.02em;color:#1a0c04;text-transform:none;text-shadow:none;box-shadow:inset 0 -3px 0 rgba(0,0,0,.18),0 0 0 2px rgba(255,246,234,.16)}
#h-offer .k .sty{margin-left:auto;display:inline-flex;align-items:center;gap:5px;color:#ffd23f}
#h-offer .k .sty .ic{width:1.35em;height:1.35em}
#h-offer .who{display:flex;align-items:center;gap:10px;margin:9px 0 4px}
#h-offer .who div b{display:block;font:600 14px/1.2 var(--sans);text-transform:none;letter-spacing:0}
#h-offer .who div span{display:block;color:var(--dim);font-size:9px;margin-top:2px}
#h-offer .who i{font-style:normal;color:var(--done)}
#h-offer .mem{font:italic 12.5px/1.35 var(--sans);text-transform:none;letter-spacing:0;color:var(--done);margin:0 0 6px}
#h-offer .brief{color:var(--ink);font-size:13.5px}
#h-offer .how{font-size:9.5px;color:var(--dim);margin:-4px 0 9px;line-height:1.5}
#h-offer .chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 11px}
.sl .chip{display:inline-flex;flex-direction:column;gap:1px;padding:5px 9px 6px;border-radius:6px;background:rgba(255,246,234,.06);border:1px solid var(--faint);font:11.5px/1.25 var(--sans);text-transform:none;letter-spacing:0;color:var(--dim);max-width:100%}
.sl .chip b{font:600 9px var(--mono);letter-spacing:.15em;text-transform:uppercase}
.sl .c-fragile b,.sl .cgk.c-fragile{color:#ffcf7a}.sl .chip.c-fragile{border-color:rgba(255,207,122,.4)}
.sl .c-urgent b,.sl .cgk.c-urgent{color:#ff8a6a}.sl .chip.c-urgent{border-color:rgba(255,138,106,.45)}
.sl .c-perishable b,.sl .cgk.c-perishable{color:#9be8a8}.sl .chip.c-perishable{border-color:rgba(155,232,168,.4)}
.sl .c-passenger b,.sl .cgk.c-passenger{color:#a8d4ff}.sl .chip.c-passenger{border-color:rgba(168,212,255,.4)}
.sl .c-story b{color:#ffd23f;text-transform:none;letter-spacing:0;font:600 12px var(--sans)}.sl .chip.c-story{border-color:rgba(255,210,63,.45)}
#h-mission .cg{display:none;grid-template-columns:auto 1fr auto;grid-template-areas:"k l v" "b b b";gap:4px 8px;align-items:baseline;margin:0 0 10px;padding:8px 0 0;border-top:1px solid var(--faint)}
#h-mission .cgk{grid-area:k;font-size:9px;letter-spacing:.15em}
#h-mission .cgl{grid-area:l;font:12px var(--sans);text-transform:none;letter-spacing:0;color:var(--dim);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
#h-mission .cgv{grid-area:v;font:500 14px var(--sans);text-transform:none;letter-spacing:0;font-variant-numeric:tabular-nums}
#h-mission .cgb{grid-area:b;height:5px;background:var(--faint);position:relative;border-radius:3px;overflow:hidden}
#h-mission .cgb i{position:absolute;inset:0 auto 0 0;background:var(--done);transition:width .35s,background .3s}
#h-mission .cg.low .cgb i{background:var(--hot)}
#h-mission .cg.hit{animation:knock .45s}
#h-mission .cg.hit .cgb i{background:var(--hot)}
@keyframes knock{0%,100%{transform:none}20%{transform:translateX(-6px)}40%{transform:translateX(5px)}60%{transform:translateX(-3px)}80%{transform:translateX(2px)}}
#h-mission .hb{display:none;height:4px;background:var(--faint);margin:-4px 0 10px;position:relative;border-radius:2px;overflow:hidden}
#h-mission .hb i{position:absolute;inset:0 auto 0 0;background:#ffd23f;box-shadow:0 0 10px #ffd23f}
#h-radio{left:28px;bottom:228px;width:min(370px,calc(100vw - 56px));display:flex;gap:11px;align-items:flex-start;padding:10px 30px 11px 11px;background:rgba(22,14,9,.86);border-left:2px solid var(--done);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);opacity:0;visibility:hidden;z-index:3;text-shadow:none;box-shadow:0 8px 30px rgba(10,5,2,.35)}
#h-radio.on{opacity:1;visibility:visible}
#h-radio.m-warn,#h-radio.m-bad{border-left-color:var(--hot)}
#h-radio.m-good{border-left-color:#ffd23f}
#h-radio .lbl{display:block;font-size:9px;margin-bottom:3px}
#h-radio .lbl b{color:var(--ink);font-weight:600}
#h-radio p{margin:0;font:14.5px/1.35 var(--sans);text-transform:none;letter-spacing:0}
#h-radio .sig{position:absolute;right:11px;top:11px;display:flex;gap:2px;align-items:flex-end;height:11px}
#h-radio .sig i{width:2px;background:var(--done);animation:sig .9s infinite ease-in-out}
#h-radio .sig i:nth-child(1){height:4px}#h-radio .sig i:nth-child(2){height:7px;animation-delay:.15s}#h-radio .sig i:nth-child(3){height:11px;animation-delay:.3s}
#h-radio.m-warn .sig i,#h-radio.m-bad .sig i{background:var(--hot)}
@keyframes sig{50%{opacity:.2}}
#h-result{width:min(430px,calc(100vw - 32px));max-height:calc(100vh - 24px);overflow:auto}
#h-result .why{color:var(--ink)}
#h-result .q{display:flex;gap:11px;align-items:flex-start;margin:2px 0 8px;padding:10px 12px;background:rgba(255,246,234,.06);border-radius:8px}
#h-result .q p{margin:0 0 3px;font:italic 14px/1.4 var(--sans);text-transform:none;letter-spacing:0}
#h-result .q .lbl{font-size:9px}
#h-result .pay{display:grid;grid-template-columns:1fr auto;gap:3px 12px;font-size:10px;color:var(--dim);margin:-6px 0 14px}
#h-result .pay b{font:500 12.5px var(--sans);color:var(--ink);text-align:right;text-transform:none;letter-spacing:0}
#h-result .pay .bad{color:var(--hot)}
#h-result .tr,#h-result .ul{display:flex;gap:8px;align-items:center;font:12.5px/1.35 var(--sans);text-transform:none;letter-spacing:0;color:var(--dim);margin:0 0 10px}
#h-result .tr .ic,#h-result .tr b{color:var(--done)}
#h-result .ul{color:#ffd23f}
#h-result .tr .ic,#h-result .ul .ic{width:18px;height:18px}
.sl .toast.sto{border-left-color:#ffd23f}.sl .toast.sto .ic{color:#ffd23f}
#sl-map .top #m-journal{margin-left:8px}
#sl-journal{pointer-events:auto;background:rgba(20,13,9,.95)}
#sl-journal .top{position:absolute;left:clamp(14px,3vw,40px);right:clamp(14px,3vw,40px);top:18px;display:flex;align-items:center;gap:18px}
#sl-journal .top h1{font:200 30px var(--sans);margin:0;text-transform:none;letter-spacing:-.01em}
#sl-journal .top .sp{margin-left:auto}
#sl-journal .perks{position:absolute;left:clamp(14px,3vw,40px);right:clamp(14px,3vw,40px);top:70px;display:flex;flex-wrap:wrap;gap:6px 18px;color:#ffd23f;font-size:10px}
#sl-journal .perks span{display:inline-flex;align-items:center;gap:6px}
#sl-journal .perks .ic{width:14px;height:14px}
#sl-journal .cols{position:absolute;left:clamp(14px,3vw,40px);right:clamp(14px,3vw,40px);top:100px;bottom:0;overflow:auto;display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:18px 30px;align-items:start;padding-bottom:28px;scrollbar-width:thin;scrollbar-color:var(--faint) transparent}
#sl-journal h2{font:600 10px var(--mono);letter-spacing:.18em;color:var(--hot);margin:0 0 4px;padding-bottom:9px;border-bottom:1px solid var(--faint)}
#sl-journal .it{padding:11px 0 13px;border-bottom:1px solid rgba(255,246,234,.08)}
#sl-journal .it .h{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
#sl-journal .it .h b{font:600 14.5px/1.25 var(--sans);text-transform:none;letter-spacing:0;display:inline-flex;align-items:center;gap:7px}
#sl-journal .it .h b .ic{width:16px;height:16px;color:var(--dim)}
#sl-journal .it>.lbl{display:block;margin-top:3px;font-size:9px}
#sl-journal .it p{margin:5px 0 0;font:12.5px/1.4 var(--sans);text-transform:none;letter-spacing:0;color:var(--dim)}
#sl-journal .it p.rw{color:#ffd23f;font-size:12px}
#sl-journal .st.done .h b{color:var(--dim)}
#sl-journal .steps{display:inline-flex;gap:3px;flex:none}
#sl-journal .steps i{width:16px;height:4px;border-radius:2px;background:var(--faint)}
#sl-journal .steps i.d{background:#ffd23f}
#sl-journal .tb{height:3px;background:var(--faint);margin:7px 0 4px;position:relative;border-radius:2px;overflow:hidden}
#sl-journal .tb i{position:absolute;inset:0 auto 0 0;background:var(--done)}
#sl-journal .pp{display:flex;gap:10px;margin:10px 0 0}
#sl-journal .pp .av{width:28px;height:28px;font-size:10px}
#sl-journal .pp b{font:600 13px var(--sans);text-transform:none;letter-spacing:0}
#sl-journal .pp p{margin-top:2px}
#sl-journal .pp p.mm{color:var(--done);font-style:italic}
#sl-journal .jb .num{font-size:16px;color:var(--done);flex:none}
#sl-journal .jb.bad .num{color:var(--hot);font:10px var(--mono);text-transform:uppercase;letter-spacing:.14em}
#sl-journal .none{font:13px/1.5 var(--sans);text-transform:none;letter-spacing:0;color:var(--dim);margin:12px 0 0}

/* touch controls */
.sl .tc{display:none;position:absolute;pointer-events:none;z-index:3}
.sl.touch .tc{display:block}
#t-pad{left:16px;bottom:18px;width:140px;height:140px;border-radius:50%;border:1px solid rgba(255,246,234,.34);background:rgba(22,14,9,.4);pointer-events:auto;touch-action:none}
#t-pad i{position:absolute;left:50%;top:50%;width:54px;height:54px;margin:-27px;border-radius:50%;background:rgba(255,246,234,.18);border:1px solid var(--ink)}
#t-pad span{position:absolute;color:var(--faint);font-size:9px}
#t-btns{right:16px;bottom:18px;width:170px;height:150px}
.sl .tc button.tb{position:absolute;touch-action:none;border-radius:50%;background:rgba(22,14,9,.5);font-size:10px;border-color:rgba(255,246,234,.4)}
.sl .tc button.tb.down{background:var(--hot);color:#1a0c04;border-color:var(--hot)}
#t-gas{right:0;bottom:0;width:84px;height:84px}
#t-brk{left:0;bottom:6px;width:64px;height:64px}
#t-bst{right:50px;top:0;width:58px;height:58px}
.sl .tmenu{display:none;position:absolute;right:16px;top:22px;gap:8px;pointer-events:none;z-index:3}
.sl.touch .tmenu{display:flex}
.sl .tmenu button{padding:0;width:40px;height:40px;border-radius:50%;background:rgba(22,14,9,.6)}

/* big map */
#sl-map{pointer-events:auto;background:#241912}
#sl-map canvas{position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:grab}
#sl-map canvas.drag{cursor:grabbing}
#sl-map .top{position:absolute;left:clamp(14px,3vw,36px);top:20px;right:clamp(14px,3vw,36px);display:flex;align-items:center;gap:16px;pointer-events:none}
#sl-map .top h1{font:200 28px var(--sans);margin:0;text-transform:none;letter-spacing:-.01em}
#sl-map .top .sp{margin-left:auto}
#sl-map .zoom{position:absolute;right:clamp(14px,3vw,36px);bottom:24px;display:flex;flex-direction:column;gap:8px}
#sl-map .zoom button{width:40px;height:40px;padding:0;border-radius:50%;background:rgba(22,14,9,.75)}
#sl-map .vig{position:absolute;inset:0;pointer-events:none;background:linear-gradient(rgba(26,12,4,.7),transparent 14%),linear-gradient(0deg,rgba(26,12,4,.5),transparent 12%)}
#sl-map .legend{position:absolute;left:clamp(14px,3vw,36px);bottom:48px;display:flex;gap:16px;color:var(--dim);font-size:9px;pointer-events:none;flex-wrap:wrap}
#sl-map .legend span{display:flex;align-items:center;gap:6px}
#sl-map .legend i{width:8px;height:8px;border-radius:50%;background:var(--hot)}#sl-map .legend i.wp{background:#b45cff}
#sl-map .legend i.q{background:none;border:1px solid var(--ink)}
#m-card{position:absolute;left:clamp(14px,3vw,36px);top:70px;width:min(320px,calc(100vw - 28px));padding:16px;display:none;z-index:3}
#m-card .k{display:flex;align-items:center;gap:8px;color:var(--hot)}
#m-card .t{font:600 20px/1.2 var(--sans);text-transform:none;letter-spacing:0;margin:6px 0 4px}
#m-card .brief{font:13px/1.4 var(--sans);text-transform:none;letter-spacing:0;color:var(--dim);margin:0 0 10px}
#m-card .meta{display:grid;grid-template-columns:repeat(4,auto);gap:4px 14px;justify-content:start;margin-bottom:12px}
#m-card .meta span{display:block;color:var(--dim);font-size:9px}
#m-card .meta b{font:500 13px var(--sans);text-transform:none;letter-spacing:0}
#m-card .x{position:absolute;right:6px;top:6px;width:28px;height:28px;padding:0;border:0}

/* phones and narrow windows */
@media (max-width:720px){
  /* phone: speed + form buttons top-left (clear of the vehicle), cash + minimap + menu buttons in the right-hand column, controls and tips at the bottom */
  #h-mission,#h-offer{left:12px;top:112px;width:calc(100vw - 24px - 134px);padding:10px 12px}
  #h-mission .t,#h-offer .t{font-size:16px}
  #h-mission .o{font-size:13px;margin-bottom:6px}
  #h-mission .clock{font-size:34px}
  #h-offer .meta{grid-template-columns:repeat(2,auto);margin-bottom:8px}
  #h-offer .brief{display:none}
  #h-stats{right:12px;top:12px;width:120px}
  #h-stats .cash{font-size:26px}
  #h-stats .bar{width:60px}
  #h-stats .fps{display:none}
  #h-stats .wanted{position:absolute;right:0;top:252px;margin:0}#h-stats .stars svg{width:17px;height:17px}#h-stats .bb{width:70px}
  #h-map{right:12px;top:72px;bottom:auto;width:122px;height:122px;box-shadow:0 0 0 2px rgba(255,246,234,.5),0 6px 20px rgba(10,5,2,.5)}
  #h-place{right:6px;top:198px;bottom:auto;width:134px;font-size:9px}
  #h-speed{left:12px;top:12px;bottom:auto}
  #h-speed .v{font-size:44px}
  #h-speed .f{display:none}
  .sl .fk{margin-top:8px}
  .sl .fk button{width:40px;padding:4px 0}
  #h-wrong{top:auto;bottom:84px;font-size:10px;max-width:calc(100vw - 24px);white-space:normal;text-align:center}
  .sl.touch #h-wrong{bottom:226px}
  #h-tip{bottom:40px;font-size:10px;gap:9px;padding:8px 14px}
  .sl.touch #h-tip{bottom:178px}
  #h-toasts{margin-top:34vh}
  .sl .tmenu{right:12px;top:218px}
  #h-result .t{font-size:30px}
  #sl-title .tag{margin-bottom:22px}
  #sl-title .ctl{display:none}
  #sl-title .col{justify-content:flex-end;padding-bottom:40px}
  #sl-title .scrim{background:linear-gradient(0deg,rgba(26,18,12,.96) 0,rgba(26,18,12,.8) 55%,rgba(26,18,12,.1) 85%)}
  #sl-title .ver{display:none}
  #sl-garage .top{flex-wrap:wrap;gap:10px;top:14px}
  #sl-garage .top h1{font-size:22px}
  #sl-garage .tabs{order:3;width:100%;margin:0;justify-content:space-between}
  #sl-garage .tabs button{flex:1;padding:8px 4px}
  #sl-garage .tabs kbd{display:none}
  #sl-garage .wallet{margin-left:auto}
  #sl-garage .wallet b{font-size:20px}
  #sl-garage .bottom{bottom:14px;gap:8px}
  #sl-garage .act .nm{font-size:26px}
  .sl .vc{flex-basis:190px;padding:11px 12px}
  #sl-map .legend,#sl-map .top .sp{display:none}
  #m-card{top:64px}
  #m-card .meta{grid-template-columns:repeat(2,auto)}
}
@media (max-height:520px){#sl-title .ctl{display:none}#sl-title h1{font-size:64px}}
@media (max-width:720px){
  #h-radio{left:12px;width:calc(100vw - 24px);bottom:96px;padding:8px 26px 9px 9px}
  .sl.touch #h-radio{bottom:236px}
  #h-radio p{font-size:13px}
  #h-offer .how,#h-offer .mem{display:none}
  #h-offer .chips .chip{flex-direction:row;gap:6px;font-size:0}#h-offer .chips .chip b{font-size:9px}
  #sl-journal .top{flex-wrap:wrap;gap:8px 14px}#sl-journal .top .sp{display:none}
  #sl-journal .perks{top:62px}#sl-journal .cols{top:92px}
}
@media (max-height:500px) and (min-width:721px){
  #h-mission,#h-offer{top:10px;left:16px;padding:9px 12px;width:min(330px,40vw)}
  #h-mission .t,#h-offer .t{font-size:15px;margin:3px 0 2px}
  #h-mission .o{font-size:12.5px;margin-bottom:6px}
  #h-mission .clock{font-size:28px}
  #h-mission .cp .lbl,#h-mission .pips{display:none}
  #h-mission .cg{margin-bottom:6px;padding-top:6px}
  #h-offer .who{margin:5px 0 2px}#h-offer .who .av{width:28px;height:28px;font-size:10px}
  #h-offer .brief{font-size:12px;margin-bottom:6px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
  #h-offer .how,#h-offer .mem{display:none}
  #h-offer .chips{margin-bottom:6px}#h-offer .chips .chip{flex-direction:row;gap:6px;font-size:0;padding:3px 8px}#h-offer .chips .chip b{font-size:9px}
  #h-offer .meta{margin-bottom:7px}#h-offer button{padding:6px 12px}
  #h-speed{left:16px;bottom:14px}#h-speed .v{font-size:50px}#h-speed .f{display:none}.sl .fk button{width:44px;padding:4px 0}
  #h-radio{left:16px;bottom:104px;width:min(330px,40vw);padding:7px 24px 8px 8px}
  #h-radio p{font-size:12.5px}#h-radio .av{width:28px;height:28px;font-size:10px}
  #h-map{width:150px;height:150px;bottom:40px;right:16px}#h-place{right:16px;bottom:14px;width:150px}
  #h-stats{right:16px;top:10px}#h-stats .cash{font-size:28px}
  #h-result{padding:14px 18px;width:min(560px,calc(100vw - 32px))}#h-result .t{font-size:24px}#h-result .stars{margin:2px 0 8px}#h-result .stars svg{width:24px;height:24px}
  #h-result .g{padding-top:8px;margin-bottom:10px}#h-result .g b{font-size:20px}
  #h-toasts{margin-top:8vh}#h-center{padding-left:min(40vw,350px)}
  #sl-journal .top{top:10px}#sl-journal .perks{top:56px}#sl-journal .cols{top:80px}
}
@media (prefers-reduced-motion:reduce){.sl *{animation:none!important;transition:none!important}}
`;
