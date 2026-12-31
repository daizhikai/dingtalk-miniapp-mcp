import { z } from 'zod';

const presets = {
  iphone_se: [320, 568, 2, 20, 0],
  android_compact: [360, 800, 3, 24, 0],
  iphone_8: [375, 667, 2, 20, 0],
  iphone_14: [390, 844, 3, 47, 34],
  iphone_max: [430, 932, 3, 59, 34],
  android_pixel: [412, 915, 2.625, 24, 0],
} as const;
const inset = z.number().int().min(0).max(120);
export const deviceSchema = z
  .object({
    preset: z.enum(Object.keys(presets) as [keyof typeof presets, ...(keyof typeof presets)[]]).optional(),
    width: z.number().int().min(240).max(1440).optional(),
    height: z.number().int().min(240).max(1440).optional(),
    dpr: z.number().min(1).max(4).optional(),
    orientation: z.enum(['portrait', 'landscape']).optional(),
    safeArea: z
      .object({
        top: inset.optional(),
        bottom: inset.optional(),
        left: inset.optional(),
        right: inset.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type DeviceInput = z.infer<typeof deviceSchema>;
export function resolveDevice(input: DeviceInput = {}) {
  const preset = input.preset ?? 'iphone_14';
  const [w, h, ratio, top, bottom] = presets[preset];
  let width = input.width ?? w,
    height = input.height ?? h;
  const orientation = input.orientation ?? (width > height ? 'landscape' : 'portrait');
  const landscape = orientation === 'landscape';
  if (width > height !== landscape) [width, height] = [height, width];
  const safeArea = {
    top: landscape ? 0 : top,
    bottom: landscape && bottom ? 21 : bottom,
    left: landscape && bottom ? top : 0,
    right: landscape && bottom ? top : 0,
    ...input.safeArea,
  };
  if (safeArea.left + safeArea.right >= width || safeArea.top + safeArea.bottom + 94 >= height)
    throw Error('Invalid safe area for device');
  return { preset, width, height, dpr: input.dpr ?? ratio, orientation, safeArea };
}
export type Device = ReturnType<typeof resolveDevice>;
