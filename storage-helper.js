// storage-helper.js — Manajemen Izin Penyimpanan & Simpan Langsung ke Galeri Perangkat
window.UltraHDStorage = (function () {
  const PERMISSION_KEY = 'uhd_storage_permission_granted';

  // 1. Meminta & mengecek izin penyimpanan media dari pengguna
  async function requestStorageAccess() {
    if (localStorage.getItem(PERMISSION_KEY) === 'true') {
      return true;
    }

    // Cek Storage Manager API (persisten storage agar cache/unduhan tidak terhapus otomatis)
    if (navigator.storage && navigator.storage.persist) {
      try {
        await navigator.storage.persist();
      } catch (e) {}
    }

    // Jika berjalan di dalam wrapper APK (Capacitor / Cordova / Android Bridge)
    if (window.AndroidBridge && typeof window.AndroidBridge.requestStoragePermission === 'function') {
      const granted = window.AndroidBridge.requestStoragePermission();
      if (granted) localStorage.setItem(PERMISSION_KEY, 'true');
      return !!granted;
    }

    localStorage.setItem(PERMISSION_KEY, 'true');
    return true;
  }

  // 2. Fungsi utama menyimpan Foto atau Video ke Galeri Perangkat
  async function saveMediaToGallery(sourceData, defaultFilename = 'UltraHD-Studio.jpg', mimeType = 'image/jpeg') {
    await requestStorageAccess();

    let blob;
    if (sourceData instanceof Blob) {
      blob = sourceData;
    } else if (typeof sourceData === 'string') {
      // Mendukung Data URL (base64) maupun Blob URL / HTTP URL
      const res = await fetch(sourceData);
      blob = await res.blob();
    } else {
      throw new Error('Format media tidak didukung untuk disimpan.');
    }

    const finalBlob = new Blob([blob], { type: mimeType || blob.type });
    const fileExt = (mimeType || blob.type).includes('video') ? 'mp4' : 'jpg';
    const cleanName = defaultFilename.includes('.')
      ? defaultFilename
      : `${defaultFilename}_${Date.now()}.${fileExt}`;

    // JALUR A: Jika memakai Native Android Bridge (APK WebView kustom)
    if (window.AndroidBridge && typeof window.AndroidBridge.saveBase64ToGallery === 'function') {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          try {
            window.AndroidBridge.saveBase64ToGallery(reader.result, cleanName, finalBlob.type);
            resolve({ ok: true, method: 'android_bridge', filename: cleanName });
          } catch (err) {
            reject(err);
          }
        };
        reader.onerror = reject;
        reader.readAsDataURL(finalBlob);
      });
    }

    // JALUR B: Standar PWA / TWA APK & Browser Mobile (Langsung masuk folder Download & terindeks Galeri)
    const blobUrl = URL.createObjectURL(finalBlob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = cleanName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();

    setTimeout(() => {
      document.body.removeChild(link);
      URL.revokeObjectURL(blobUrl);
    }, 1500);

    return { ok: true, method: 'direct_download', filename: cleanName };
  }

  // 3. Alternatif jika user ingin langsung bagikan / simpan via menu Android Share
  async function shareOrSaveNative(sourceData, filename = 'UltraHD-Studio.jpg', mimeType = 'image/jpeg') {
    const res = sourceData instanceof Blob ? { blob: async () => sourceData } : await fetch(sourceData);
    const blob = await res.blob();
    const file = new File([blob], filename, { type: mimeType || blob.type });

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: 'Hasil Ultra-HD Studio',
        text: 'Dijernihkan dengan Ultra-HD Studio 4K'
      });
      return true;
    }
    return saveMediaToGallery(blob, filename, mimeType);
  }

  return {
    requestStorageAccess,
    saveMediaToGallery,
    shareOrSaveNative
  };
})();
