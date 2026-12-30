/* Direct, offline PDF export for the already-rendered roster pages. */
(function () {
  'use strict';

  const A4_WIDTH_MM = 210;
  const A4_HEIGHT_MM = 297;
  const CAPTURE_SCALE = 1.65;
  let previousObjectUrl = '';

  function isIOSBrowser() {
    const ua = navigator.userAgent || '';
    const platform = navigator.platform || '';
    return /iPad|iPhone|iPod/.test(ua) || (platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function pauseForPaint() {
    return new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 40)));
  }

  function waitForAssets(page) {
    const images = Array.from(page.querySelectorAll('img'));
    const imagePromises = images.map(img => {
      if (img.complete && img.naturalWidth > 0) return Promise.resolve();
      if (typeof img.decode === 'function') return img.decode().catch(() => undefined);
      return new Promise(resolve => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
        setTimeout(resolve, 1500);
      });
    });
    const fontPromise = document.fonts && document.fonts.ready
      ? Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 900))])
      : Promise.resolve();
    return Promise.all([fontPromise, ...imagePromises]);
  }

  function makeCaptureClone(page) {
    const stage = document.createElement('div');
    stage.className = 'pdf-export-capture-stage';
    stage.setAttribute('data-pdf-capture-stage', 'true');
    stage.setAttribute('aria-hidden', 'true');

    const clone = page.cloneNode(true);
    clone.classList.add('pdf-export-capture-page');
    clone.style.setProperty('position', 'relative', 'important');
    clone.style.setProperty('inset', 'auto', 'important');
    clone.style.setProperty('top', '0', 'important');
    clone.style.setProperty('right', 'auto', 'important');
    clone.style.setProperty('transform', 'none', 'important');
    clone.style.setProperty('zoom', '1', 'important');
    clone.style.setProperty('width', '210mm', 'important');
    clone.style.setProperty('height', '297mm', 'important');
    clone.style.setProperty('margin', '0', 'important');
    clone.style.setProperty('overflow', 'hidden', 'important');

    // Override the app's narrow-viewport header tweaks so the A4 export is identical on phones and desktop.
    const header = clone.querySelector('.pdf-sheet-header');
    if (header) {
      header.style.setProperty('grid-template-columns', '1.05fr 1.65fr 1.05fr', 'important');
      header.style.setProperty('gap', '3mm', 'important');
      header.style.setProperty('padding', '3mm 4mm', 'important');
    }
    clone.querySelectorAll('.pdf-header-field').forEach(node => node.style.setProperty('font-size', '9.2px', 'important'));
    clone.querySelectorAll('.pdf-school-badge strong').forEach(node => node.style.setProperty('font-size', '10.2px', 'important'));
    // Shape each label horizontally, then rotate it as one block in the capture clone.
    // This avoids html2canvas breaking Arabic text in vertical writing-mode.
    clone.querySelectorAll('.pdf-vlabel').forEach(label => {
      const cell = label.closest('th');
      if (cell) cell.classList.add('pdf-export-rotated-label-cell');
      label.classList.add('pdf-export-rotated-label');
      const hasArabic = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/.test(label.textContent || '');
      label.style.setProperty('writing-mode', 'horizontal-tb', 'important');
      label.style.setProperty('direction', hasArabic ? 'rtl' : 'ltr', 'important');
      label.style.setProperty('unicode-bidi', 'isolate', 'important');
      label.style.setProperty('display', 'block', 'important');
      label.style.setProperty('position', 'absolute', 'important');
      label.style.setProperty('left', '50%', 'important');
      label.style.setProperty('top', '50%', 'important');
      label.style.setProperty('width', '33mm', 'important');
      label.style.setProperty('max-width', '33mm', 'important');
      label.style.setProperty('max-height', 'none', 'important');
      label.style.setProperty('white-space', 'normal', 'important');
      label.style.setProperty('word-break', 'normal', 'important');
      label.style.setProperty('overflow-wrap', 'normal', 'important');
      label.style.setProperty('text-align', 'center', 'important');
      label.style.setProperty('line-height', '1.08', 'important');
      label.style.setProperty('transform-origin', 'center center', 'important');
      label.style.setProperty('transform', 'translate(-50%, -50%) rotate(90deg)', 'important');
    });
    stage.appendChild(clone);
    return { stage, clone };
  }

  async function capturePage(page) {
    await waitForAssets(page);
    const { stage, clone } = makeCaptureClone(page);
    document.body.appendChild(stage);
    try {
      const canvas = await window.html2canvas(clone, {
        backgroundColor: '#ffffff',
        scale: CAPTURE_SCALE,
        useCORS: true,
        allowTaint: false,
        logging: false,
        scrollX: 0,
        scrollY: 0,
        windowWidth: Math.max(window.innerWidth, 794),
        windowHeight: Math.max(window.innerHeight, 1123),
        onclone: clonedDocument => {
          const clonedStage = clonedDocument.querySelector('[data-pdf-capture-stage]');
          if (clonedStage) {
            clonedStage.style.setProperty('visibility', 'visible', 'important');
            clonedStage.style.setProperty('left', '0', 'important');
            clonedStage.style.setProperty('top', '0', 'important');
            clonedStage.style.setProperty('z-index', '10000', 'important');
          }
        }
      });
      if (!canvas.width || !canvas.height) throw new Error('تعذر رسم صفحة القائمة');
      return canvas;
    } finally {
      stage.remove();
    }
  }

  function setStatus(message, state, linkUrl) {
    const status = document.getElementById('pdfExportStatus');
    if (!status) return;
    status.replaceChildren();
    const text = document.createElement('span');
    text.className = 'pdf-export-status-text';
    text.textContent = message;
    status.appendChild(text);
    if (linkUrl) {
      const link = document.createElement('a');
      link.className = 'pdf-export-download-link';
      link.href = linkUrl;
      link.download = 'sijil-roster.pdf';
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = isIOSBrowser() ? 'افتح PDF ثم اختر مشاركة ← حفظ في الملفات' : 'إعادة تنزيل PDF';
      status.appendChild(link);
    }
    if (state !== 'busy') {
      if (state !== 'error') {
        const printButton = document.createElement('button');
        printButton.type = 'button';
        printButton.className = 'pdf-export-action';
        printButton.textContent = 'طباعة مباشرة';
        printButton.addEventListener('click', () => {
          try {
            if (window.AndroidPrintBridge && typeof window.AndroidPrintBridge.printSheets === 'function') {
              window.AndroidPrintBridge.printSheets();
            } else if (typeof window.print === 'function') {
              window.print();
            } else {
              setStatus('الطباعة المباشرة غير متاحة هنا؛ افتح ملف PDF واطبعه.', 'error', linkUrl);
            }
          } catch (error) {
            setStatus('تعذر فتح نافذة الطباعة؛ افتح ملف PDF واطبعه.', 'error', linkUrl);
          }
        });
        status.appendChild(printButton);
      }
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'pdf-export-action';
      close.textContent = 'إغلاق';
      close.addEventListener('click', () => status.classList.remove('is-visible'));
      status.appendChild(close);
    }
    status.classList.add('is-visible');
    status.dataset.state = state;
  }

  function makeFileName() {
    const day = new Date().toISOString().slice(0, 10);
    return `sijil-roster-${day}.pdf`;
  }

  window.exportGeneratedPDF = async function (triggerButton) {
    const buttons = Array.from(document.querySelectorAll('[data-pdf-export-button]'));
    if (buttons.some(button => button.disabled)) return;
    const originalLabels = buttons.map(button => button.querySelector('.pdf-button-label') || button);
    const originalText = originalLabels.map(node => node.textContent);
    buttons.forEach(button => {
      button.disabled = true;
      button.classList.add('is-exporting');
      button.setAttribute('aria-busy', 'true');
      const label = button.querySelector('.pdf-button-label') || button;
      label.textContent = 'جارٍ تجهيز PDF…';
    });
    setStatus('جارٍ تجهيز صفحات PDF… لا تغلق هذه الصفحة.', 'busy');

    // Let the user see the pressed/busy state before rendering canvases.
    await pauseForPaint();
    let pdf;
    try {
      if (!window.html2canvas || !window.jspdf || !window.jspdf.jsPDF) {
        throw new Error('مكتبات PDF المحلية غير متاحة. أعد تحميل الصفحة وحاول مجدداً.');
      }
      if (typeof window.generateAllSheets === 'function') window.generateAllSheets();
      const pages = Array.from(document.querySelectorAll('#preview-container .a4-scale-wrapper:not(.hidden-by-filter) .a4-page'));
      if (!pages.length) throw new Error('لا توجد صفحات جاهزة للتصدير.');

      pdf = new window.jspdf.jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true, putOnlyUsedFonts: true });
      for (let index = 0; index < pages.length; index++) {
        setStatus(`جارٍ تجهيز الصفحة ${index + 1} من ${pages.length}…`, 'busy');
        const canvas = await capturePage(pages[index]);
        const image = canvas.toDataURL('image/png');
        if (index > 0) pdf.addPage('a4', 'portrait');
        pdf.addImage(image, 'PNG', 0, 0, A4_WIDTH_MM, A4_HEIGHT_MM, undefined, 'FAST');
        canvas.width = 1;
        canvas.height = 1;
        await pauseForPaint();
      }

      const blob = pdf.output('blob');
      if (!blob || blob.size < 1000) throw new Error('ملف PDF الناتج فارغ أو غير مكتمل.');
      const fileName = makeFileName();
      const nativeBridge = window.AndroidPrintBridge;
      if (nativeBridge && typeof nativeBridge.savePDF === 'function') {
        // Android WebView cannot download a blob: pass the PDF to the native
        // document picker, which lets the user choose where to save it.
        const dataUrl = pdf.output('datauristring');
        const comma = dataUrl.indexOf(',');
        if (comma < 0 || !nativeBridge.savePDF(dataUrl.slice(comma + 1), fileName)) {
          throw new Error('تعذر فتح شاشة حفظ PDF في التطبيق.');
        }
        setStatus('اختر مكان حفظ ملف PDF من شاشة الحفظ.', 'native');
        setStatusFilename(fileName);
        return;
      }
      if (previousObjectUrl) URL.revokeObjectURL(previousObjectUrl);
      previousObjectUrl = URL.createObjectURL(blob);
      const downloadLink = document.createElement('a');
      downloadLink.href = previousObjectUrl;
      downloadLink.download = fileName;
      downloadLink.style.display = 'none';
      document.body.appendChild(downloadLink);

      if (isIOSBrowser()) {
        // iOS Safari often ignores scripted downloads of async-generated Blob URLs.
        // Keep an explicit, user-tapped link visible instead of claiming it auto-saved.
        setStatus(`اكتمل تجهيز ${pages.length} صفحة. اضغط الرابط لفتح PDF ثم احفظه في «الملفات».`, 'ready', previousObjectUrl);
      } else {
        downloadLink.click();
        setStatus(`PDF جاهز (${pages.length} صفحة). إذا لم يبدأ التنزيل، اضغط الرابط.`, 'done', previousObjectUrl);
      }
      setStatusFilename(fileName);
      downloadLink.remove();
    } catch (error) {
      console.error('PDF export failed:', error);
      const safeMessage = error && error.message ? error.message : 'حدث خطأ غير متوقع أثناء إنشاء PDF.';
      setStatus(`تعذر إنشاء الملف: ${safeMessage}`, 'error');
    } finally {
      buttons.forEach((button, index) => {
        button.disabled = false;
        button.classList.remove('is-exporting');
        button.removeAttribute('aria-busy');
        const label = button.querySelector('.pdf-button-label') || button;
        label.textContent = originalText[index];
      });
      if (triggerButton) triggerButton.classList.remove('is-exporting');
    }
  };

  function setStatusFilename(fileName) {
    const status = document.getElementById('pdfExportStatus');
    if (status) status.dataset.filename = fileName;
  }
})();
