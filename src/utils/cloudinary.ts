import type { StoreSettings } from '../types/store';

const CLOUD_NAME_STORAGE_KEY = 'bahi_cloudinary_cloud_name';
const UPLOAD_PRESET_STORAGE_KEY = 'bahi_cloudinary_upload_preset';

export interface CloudinaryConfig {
  cloudName: string;
  uploadPreset: string;
}

export function getCloudinaryConfig(settings?: StoreSettings | null): CloudinaryConfig {
  let savedCloud = '';
  let savedPreset = '';
  try {
    savedCloud = localStorage.getItem(CLOUD_NAME_STORAGE_KEY) || '';
    savedPreset = localStorage.getItem(UPLOAD_PRESET_STORAGE_KEY) || '';
  } catch {
    // Ignore storage read failures
  }

  const envCloud = String(import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || '').trim();
  const envPreset = String(import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || '').trim();

  const cloudName =
    String(settings?.cloudinaryCloudName || '').trim() || savedCloud.trim() || envCloud;
  const uploadPreset =
    String(settings?.cloudinaryUploadPreset || '').trim() || savedPreset.trim() || envPreset;

  return { cloudName, uploadPreset };
}

export function saveLocalCloudinaryConfig(cloudName: string, uploadPreset: string): void {
  try {
    localStorage.setItem(CLOUD_NAME_STORAGE_KEY, cloudName.trim());
    localStorage.setItem(UPLOAD_PRESET_STORAGE_KEY, uploadPreset.trim());
  } catch {
    // Ignore storage quota errors
  }
}

export function compressImageToJpegBlob(
  input: File | Blob,
  maxDim = 1200,
  quality = 0.82
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(input);
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(input);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (blob) {
              resolve(blob);
            } else {
              resolve(input);
            }
          },
          'image/jpeg',
          quality
        );
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(input);
  });
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  try {
    const res = await fetch(dataUrl);
    if (res.ok) {
      return await res.blob();
    }
  } catch {
    // Fallback to manual decoding below
  }

  const parts = dataUrl.split(',');
  if (parts.length < 2) {
    throw new Error('صيغة الصورة غير صالحة');
  }
  const mimeMatch = /data:([^;]+);/i.exec(parts[0]);
  const mime = mimeMatch?.[1] || 'image/jpeg';
  const binary = atob(parts[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function uploadBlobToCloudinary(params: {
  blob: Blob;
  cloudName: string;
  uploadPreset: string;
  fileName?: string;
}): Promise<string> {
  const cloudName = params.cloudName.trim();
  const uploadPreset = params.uploadPreset.trim();

  if (!cloudName || !uploadPreset) {
    throw new Error(
      'يرجى إدخال Cloud Name و Upload Preset لخدمة Cloudinary أولاً من إعدادات رفع الصور.'
    );
  }

  const compressedBlob = await compressImageToJpegBlob(params.blob, 1200, 0.82);

  const formData = new FormData();
  const cleanName = (params.fileName || 'product.jpg').replace(/\.[^.]+$/, '') + '.jpg';
  formData.append('file', compressedBlob, cleanName);
  formData.append('upload_preset', uploadPreset);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`;
  const res = await fetch(endpoint, {
    method: 'POST',
    body: formData,
  });

  const payload = (await res.json().catch(() => null)) as {
    secure_url?: string;
    url?: string;
    error?: { message?: string };
  } | null;

  if (!res.ok) {
    const detail = payload?.error?.message || `HTTP ${res.status}`;
    throw new Error(`فشل رفع الصورة إلى Cloudinary: ${detail}`);
  }

  const secureUrl = String(payload?.secure_url || payload?.url || '').trim();
  if (!secureUrl.startsWith('https://')) {
    throw new Error('لم يُرجع Cloudinary رابط صورة صالح (secure_url)');
  }

  return secureUrl;
}
