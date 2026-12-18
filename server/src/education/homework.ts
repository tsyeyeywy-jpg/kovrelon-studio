import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { extractDocument, ocrImage } from '../docs/extract.js';

const IMAGES = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff', '.gif']);

export interface HomeworkRead {
  format: string;
  /** False when no extractor ran (for example an image and Tesseract is not configured). */
  readable: boolean;
  text: string;
  warnings: string[];
}

/**
 * Homework file text. Images go through Tesseract only when it is configured.
 * This function never sends the file to a model.
 */
export async function readHomework(buf: Buffer, name: string, tools: { tesseract: string | null; pdftoppm: string | null }): Promise<HomeworkRead> {
  const ext = path.extname(name).toLowerCase();
  if (IMAGES.has(ext)) {
    if (!tools.tesseract) {
      return {
        format: 'image',
        readable: false,
        text: '',
        warnings: ['Tesseract не настроен. Текст на изображении, в том числе рукописный, не распознан. Изображение не отправлялось в модель.'],
      };
    }
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-edu-'));
    try {
      const file = path.join(dir, `page${ext}`);
      await fs.writeFile(file, buf);
      const text = (await ocrImage(tools.tesseract, file)).trim();
      return {
        format: 'image',
        readable: true,
        text,
        warnings: text
          ? ['Текст снят локальным Tesseract. Пустая или кривая рукопись может быть прочитана неверно.']
          : ['Tesseract запущен, но текст не найден. Рукопись не считается прочитанной.'],
      };
    } catch (e) {
      return { format: 'image', readable: false, text: '', warnings: [`Tesseract завершился с ошибкой: ${(e as Error).message}`] };
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
  const doc = await extractDocument(buf, name, { tesseract: tools.tesseract, pdftoppm: tools.pdftoppm });
  const text = doc.pages.map((p) => p.text).join('\n\n').trim();
  return { format: doc.format, readable: text.length > 0, text, warnings: doc.warnings };
}
