// Persian-first single page panel for ChatGPT Static Publisher.
// Self-contained HTML; no build step needed.

export const PANEL_HTML = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>چابک‌ساز — انتشار سایت HTML</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: Tahoma, "Segoe UI", system-ui, sans-serif;
      background: #f4f6fb;
      color: #18212f;
      line-height: 1.8;
    }
    main {
      max-width: 760px;
      margin: 0 auto;
      padding: 24px 16px 48px;
    }
    header h1 { font-size: 1.5rem; margin: 0 0 8px; }
    header p { margin: 0 0 20px; color: #4a5568; }
    .card {
      background: #fff;
      border: 1px solid #dde3ee;
      border-radius: 12px;
      padding: 16px;
      margin-bottom: 16px;
      box-shadow: 0 1px 2px rgba(16, 24, 40, 0.04);
    }
    label { display: block; font-weight: 700; margin-bottom: 8px; }
    textarea {
      width: 100%;
      min-height: 220px;
      resize: vertical;
      border: 1px solid #c7d0df;
      border-radius: 8px;
      padding: 10px;
      font-family: ui-monospace, Consolas, monospace;
      font-size: 0.85rem;
      direction: ltr;
      text-align: left;
    }
    input[type="file"] { width: 100%; margin-top: 10px; }
    input[type="text"] {
      width: 100%;
      border: 1px solid #c7d0df;
      border-radius: 8px;
      padding: 10px;
      font-size: 1rem;
      direction: ltr;
      text-align: left;
    }
    .hint { font-size: 0.85rem; color: #5a667a; margin: 8px 0 0; }
    button {
      border: 0;
      border-radius: 8px;
      padding: 12px 20px;
      font-size: 1rem;
      font-family: inherit;
      cursor: pointer;
      background: #2457d6;
      color: #fff;
    }
    button:disabled { opacity: 0.55; cursor: not-allowed; }
    button.secondary { background: #e7ecf7; color: #1c3a8a; }
    .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    .msg { margin-top: 12px; padding: 10px 12px; border-radius: 8px; font-size: 0.95rem; }
    .msg.error { background: #fde8e8; color: #9b1c1c; }
    .msg.ok { background: #e6f6ec; color: #1b6b3a; }
    .msg.hidden { display: none; }
    .result-url {
      direction: ltr;
      text-align: left;
      word-break: break-all;
      background: #f1f4fa;
      border-radius: 8px;
      padding: 10px;
      font-family: ui-monospace, Consolas, monospace;
      font-size: 0.9rem;
    }
    a.open { color: #2457d6; display: inline-block; margin-top: 10px; }
    .counter { font-size: 0.8rem; color: #5a667a; margin-top: 6px; }
  </style>
</head>
<body>
  <main>
    <header>
      <h1>انتشار سایت HTML با چابک‌ساز</h1>
      <p>HTML ساخته‌شده با ChatGPT را اینجا بچسبانید یا بارگذاری کنید تا یک لینک عمومی بگیرید.</p>
    </header>

    <div class="card">
      <label for="html">کد HTML</label>
      <textarea id="html" placeholder="<!doctype html> ..." spellcheck="false"></textarea>
      <div class="counter" id="counter">۰ بایت</div>
      <label for="file" style="margin-top:12px">یا فایل index.html را انتخاب کنید</label>
      <input id="file" type="file" accept=".html,.htm,text/html">
      <p class="hint">فقط یک فایل HTML مستقل بپذیریم؛ CSS و JS باید داخل همان فایل باشند. حداکثر حجم: <span id="maxSize">۵۱۲ کیلوبایت</span>.</p>
    </div>

    <div class="card">
      <label for="slug">نشانی دلخواه (اختیاری)</label>
      <input id="slug" type="text" placeholder="my-site" autocomplete="off" maxlength="32">
      <p class="hint">حروف کوچک انگلیسی، عدد و خط تیره؛ ۳ تا ۳۲ نویسه. اگر خالی باشد، نشانی تصادفی ساخته می‌شود. نشانی تکراری هرگز بازنویسی نمی‌شود.</p>
    </div>

    <div class="card" id="turnstile-card" style="display:none">
      <label>تأیید امنیتی</label>
      <div id="turnstile"></div>
    </div>

    <button id="publish">انتشار</button>

    <div class="msg hidden" id="msg"></div>

    <div class="card" id="result" style="display:none">
      <label>لینک انتشار</label>
      <div class="result-url" id="result-url"></div>
      <div class="row" style="margin-top:12px">
        <button type="button" class="secondary" id="copy">کپی لینک</button>
        <a class="open" id="open" href="#" target="_blank" rel="noopener noreferrer">باز کردن سایت</a>
      </div>
      <label style="margin-top:16px">کد ویرایش و حذف (محرمانه)</label>
      <div class="result-url" id="result-token"></div>
      <div class="row" style="margin-top:8px">
        <button type="button" class="secondary" id="copy-token">کپی کد ویرایش</button>
      </div>
      <p class="hint">این کد فقط یک بار نمایش داده می‌شود. آن را در جای امن نگه دارید؛ هر کس این کد را داشته باشد می‌تواند سایت را ویرایش یا حذف کند.</p>
    </div>

    <div class="card">
      <label>ویرایش یا حذف سایت موجود</label>
      <p class="hint" style="margin-top:0">کد HTML جدید را در کادر بالا بگذارید، سپس نشانی سایت و کد ویرایش را وارد کنید.</p>
      <input id="edit-slug" type="text" placeholder="my-site" autocomplete="off" maxlength="32">
      <input id="edit-token" type="text" placeholder="کد ویرایش ۶۴ نویسه‌ای" autocomplete="off" maxlength="64" style="margin-top:10px">
      <div class="row" style="margin-top:12px">
        <button type="button" id="update-site">به‌روزرسانی HTML</button>
        <button type="button" class="secondary" id="delete-site">حذف سایت</button>
      </div>
      <div class="msg hidden" id="edit-msg"></div>
    </div>
  </main>

  <script>
    (function () {
      var htmlEl = document.getElementById('html');
      var fileEl = document.getElementById('file');
      var slugEl = document.getElementById('slug');
      var publishBtn = document.getElementById('publish');
      var msgEl = document.getElementById('msg');
      var resultEl = document.getElementById('result');
      var resultUrlEl = document.getElementById('result-url');
      var copyBtn = document.getElementById('copy');
      var openEl = document.getElementById('open');
      var counterEl = document.getElementById('counter');
      var maxSizeEl = document.getElementById('maxSize');
      var turnstileCard = document.getElementById('turnstile-card');
      var resultTokenEl = document.getElementById('result-token');
      var copyTokenBtn = document.getElementById('copy-token');
      var editSlugEl = document.getElementById('edit-slug');
      var editTokenEl = document.getElementById('edit-token');
      var updateBtn = document.getElementById('update-site');
      var deleteBtn = document.getElementById('delete-site');
      var editMsgEl = document.getElementById('edit-msg');
      var turnstileToken = '';
      var maxBytes = 512 * 1024;

      var errors = {
        invalid_json: 'درخواست نامعتبر است.',
        unsupported_media_type: 'نوع درخواست پشتیبانی نمی‌شود.',
        request_too_large: 'حجم HTML از حد مجاز بیشتر است.',
        request_timeout: 'زمان ارسال تمام شد. دوباره تلاش کنید.',
        invalid_slug: 'نشانی دلخواه نامعتبر است.',
        html_too_large: 'حجم HTML از حد مجاز بیشتر است.',
        empty_html: 'کد HTML خالی است.',
        invalid_html: 'فایل باید یک سند کامل HTML باشد.',
        unsupported_format: 'فقط فایل مستقل HTML پذیرفته می‌شود؛ ZIP پشتیبانی نمی‌شود.',
        slug_taken: 'این نشانی قبلاً استفاده شده است. نشانی دیگری انتخاب کنید.',
        turnstile_failed: 'تأیید امنیتی ناموفق بود. دوباره تلاش کنید.',
        unauthorized: 'اجازه انتشار ندارید.',
        rate_limited: 'تعداد تلاش‌ها زیاد بود. کمی بعد دوباره تلاش کنید.',
        publishing_disabled: 'انتشار در حال حاضر غیرفعال است.',
        content_origin_not_configured: 'دامنه محتوای جداگانه تنظیم نشده است.',
        invalid_edit_token: 'کد ویرایش نامعتبر است.',
        not_found: 'سایت پیدا نشد.',
        storage_unavailable: 'ذخیره‌سازی موقتاً در دسترس نیست.',
        network_error: 'ارتباط با سرور برقرار نشد.'
      };

      function setEditMsg(text, kind) {
        editMsgEl.textContent = text;
        editMsgEl.className = 'msg ' + (kind || 'error');
      }

      function setMsg(text, kind) {
        msgEl.textContent = text;
        msgEl.className = 'msg ' + (kind || 'error');
      }

      function updateCounter() {
        var size = new TextEncoder().encode(htmlEl.value).length;
        counterEl.textContent = size.toLocaleString('fa-IR') + ' بایت';
        if (size > maxBytes) {
          counterEl.style.color = '#9b1c1c';
        } else {
          counterEl.style.color = '';
        }
      }

      htmlEl.addEventListener('input', updateCounter);

      fileEl.addEventListener('change', function () {
        var file = fileEl.files && fileEl.files[0];
        if (!file) return;
        if (file.size > maxBytes) {
          setMsg(errors.html_too_large, 'error');
          fileEl.value = '';
          return;
        }
        var reader = new FileReader();
        reader.onload = function () {
          htmlEl.value = String(reader.result || '');
          updateCounter();
          msgEl.className = 'msg hidden';
        };
        reader.onerror = function () {
          setMsg('خواندن فایل ممکن نشد.', 'error');
        };
        reader.readAsText(file, 'utf-8');
      });

      copyBtn.addEventListener('click', function () {
        var url = resultUrlEl.textContent || '';
        if (!url) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(function () {
            copyBtn.textContent = 'کپی شد';
            setTimeout(function () { copyBtn.textContent = 'کپی لینک'; }, 1500);
          }, function () {
            setMsg('کپی خودکار ممکن نشد؛ لینک را دستی انتخاب کنید.', 'error');
          });
        } else {
          setMsg('کپی خودکار ممکن نشد؛ لینک را دستی انتخاب کنید.', 'error');
        }
      });

      function loadConfig() {
        fetch('/api/config', { cache: 'no-store' })
          .then(function (r) { return r.json(); })
          .then(function (cfg) {
            if (cfg && typeof cfg.maxHtmlBytes === 'number') {
              maxBytes = cfg.maxHtmlBytes;
              maxSizeEl.textContent = Math.round(maxBytes / 1024).toLocaleString('fa-IR') + ' کیلوبایت';
            }
            if (cfg && cfg.turnstileSiteKey) {
              turnstileCard.style.display = '';
              var s = document.createElement('script');
              s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
              s.async = true;
              s.defer = true;
              s.onload = function () {
                if (window.turnstile) {
                  window.turnstile.render('#turnstile', {
                    sitekey: cfg.turnstileSiteKey,
                    callback: function (token) { turnstileToken = token; },
                    'error-callback': function () { turnstileToken = ''; },
                    'expired-callback': function () { turnstileToken = ''; }
                  });
                }
              };
              document.head.appendChild(s);
            }
          })
          .catch(function () {});
      }

      publishBtn.addEventListener('click', function () {
        var html = htmlEl.value;
        if (!html || html.trim().length === 0) {
          setMsg(errors.empty_html, 'error');
          return;
        }
        publishBtn.disabled = true;
        publishBtn.textContent = 'در حال انتشار...';
        msgEl.className = 'msg hidden';
        resultEl.style.display = 'none';

        var payload = { html: html };
        var slug = slugEl.value.trim();
        if (slug) payload.slug = slug;
        if (turnstileToken) payload.turnstileToken = turnstileToken;

        fetch('/api/publish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        })
          .then(function (r) {
            return r.json().then(function (data) {
              return { status: r.status, data: data };
            });
          })
          .then(function (res) {
            if (res.status === 201 && res.data && res.data.url) {
              resultUrlEl.textContent = res.data.url;
              resultTokenEl.textContent = res.data.editToken || '';
              openEl.href = res.data.url;
              resultEl.style.display = '';
              setMsg('سایت شما منتشر شد.', 'ok');
              if (window.turnstile) window.turnstile.reset();
              turnstileToken = '';
            } else {
              var code = res.data && res.data.error;
              setMsg(errors[code] || 'انتشار ناموفق بود.', 'error');
            }
          })
          .catch(function () {
            setMsg(errors.network_error, 'error');
          })
          .then(function () {
            publishBtn.disabled = false;
            publishBtn.textContent = 'انتشار';
          });
      });

      copyTokenBtn.addEventListener('click', function () {
        var token = resultTokenEl.textContent || '';
        if (!token) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(token).then(function () {
            copyTokenBtn.textContent = 'کپی شد';
            setTimeout(function () { copyTokenBtn.textContent = 'کپی کد ویرایش'; }, 1500);
          }, function () {
            setEditMsg('کپی خودکار ممکن نشد؛ کد را دستی انتخاب کنید.', 'error');
          });
        } else {
          setEditMsg('کپی خودکار ممکن نشد؛ کد را دستی انتخاب کنید.', 'error');
        }
      });

      updateBtn.addEventListener('click', function () {
        var slug = editSlugEl.value.trim();
        var token = editTokenEl.value.trim();
        var html = htmlEl.value;
        if (!slug || !token) { setEditMsg('نشانی سایت و کد ویرایش لازم است.', 'error'); return; }
        if (!html || html.trim().length === 0) { setEditMsg(errors.empty_html, 'error'); return; }
        updateBtn.disabled = true;
        fetch('/api/sites/' + encodeURIComponent(slug), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'X-Edit-Token': token },
          body: JSON.stringify({ html: html })
        }).then(function (r) { return r.json().then(function (data) { return { status: r.status, data: data }; }); })
          .then(function (res) {
            if (res.status === 200 && res.data && res.data.ok) {
              setEditMsg('سایت به‌روزرسانی شد. نسخه: ' + res.data.version, 'ok');
            } else {
              setEditMsg(errors[res.data && res.data.error] || 'به‌روزرسانی ناموفق بود.', 'error');
            }
          })
          .catch(function () { setEditMsg(errors.network_error, 'error'); })
          .then(function () { updateBtn.disabled = false; });
      });

      deleteBtn.addEventListener('click', function () {
        var slug = editSlugEl.value.trim();
        var token = editTokenEl.value.trim();
        if (!slug || !token) { setEditMsg('نشانی سایت و کد ویرایش لازم است.', 'error'); return; }
        if (!window.confirm('این سایت حذف شود؟ این کار برگشت‌پذیر نیست.')) return;
        deleteBtn.disabled = true;
        fetch('/api/sites/' + encodeURIComponent(slug), {
          method: 'DELETE',
          headers: { 'X-Edit-Token': token }
        }).then(function (r) { return r.json().then(function (data) { return { status: r.status, data: data }; }); })
          .then(function (res) {
            if (res.status === 200 && res.data && res.data.deleted) {
              setEditMsg('سایت حذف شد.', 'ok');
            } else {
              setEditMsg(errors[res.data && res.data.error] || 'حذف ناموفق بود.', 'error');
            }
          })
          .catch(function () { setEditMsg(errors.network_error, 'error'); })
          .then(function () { deleteBtn.disabled = false; });
      });

      updateCounter();
      loadConfig();
    })();
  </script>
</body>
</html>
`;
