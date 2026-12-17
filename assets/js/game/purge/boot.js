// 只按记录声明的版本装载，不用新版规则猜测旧局。
(() => {
  'use strict';
  const entry = document.currentScript;
  const base = new URL('versions/', entry.src);
  const id = new URLSearchParams(location.search).get('replay');
  const message = () => document.getElementById('pgReplayMessage');
  function showStatus(reason) {
    document.documentElement.classList.add('pg-replay');
    message().hidden = false;
    message().textContent = reason;
  }
  function load(rules) {
    const root = new URL(rules + '/', base);
    for (const file of ['engine.js', 'ui.js']) {
      const script = document.createElement('script');
      script.async = false;
      script.src = new URL(file, root);
      script.onerror = () => showStatus('无法加载 ' + rules + ' 版清障协议，请刷新重试。');
      document.body.appendChild(script);
    }
  }
  if (id === null) { load(entry.dataset.rules); return; }

  async function replay() {
    showStatus('正在读取回放…');
    let record;
    if (id === 'local') {
      window.addEventListener('hashchange', () => location.reload(), {once:true});
      const p = new URLSearchParams(location.hash.slice(1));
      record = { name:'本局', rules:p.get('rules'), seed:Number(p.get('seed') ?? NaN), mode:p.get('mode'), actions:p.get('actions') };
    } else {
      if (!/^[a-f0-9]{12}$/.test(id)) return showStatus('回放链接中的成绩编号不正确。');
      const response = await fetch('api.php?action=pg_replay&id=' + id, {cache:'no-store'});
      if (response.status === 404) return showStatus('这条成绩没有可用的回放。');
      const result = await response.json();
      if (!response.ok || !result.ok) return showStatus(result.error || '无法读取回放。');
      record = result.data;
    }
    if (typeof record.rules !== "string" || !/^p\d+\.\d+$/.test(record.rules)) return showStatus('回放版本不正确。');
    if (record.rules !== entry.dataset.rules) {
      const root = new URL(record.rules + '/', base);
      const response = await fetch(new URL('stage.html', root));
      if (!response.ok) return showStatus('未找到 ' + record.rules + ' 版回放界面。');
      const saved = new DOMParser().parseFromString(await response.text(), 'text/html');
      if (!saved.getElementById('pgStage')) throw Error();
      const css = document.getElementById('pgStyle');
      await new Promise((resolve,reject) => {
        css.onload = resolve;
        css.onerror = reject;
        css.href = new URL('purge.css', root);
      });
      document.getElementById('pgResult').remove();
      document.getElementById('pgConfirm').remove();
      document.getElementById('pgStage').replaceWith(...saved.body.children);
      message().hidden = false;
    }
    window.PurgeReplay = record;
    load(record.rules);
  }
  replay().catch(() => showStatus('回放读取失败，请刷新重试。'));
})();
