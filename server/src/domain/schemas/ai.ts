import { z } from 'zod';
import { MEAL_TYPES } from '../../db/schema.js';
import { id, isoDate, location, productName, unit } from './shared.js';

const AI_CHAT_SCREENS = ['home', 'planning', 'recipes', 'stock', 'shopping', 'budget'] as const;

const dataImageUrl = z
  .string()
  .max(900_000)
  .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, 'Image must be a JPEG, PNG or WebP data URL');

export const aiChat = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(2000),
      }),
    )
    .min(1)
    .max(12)
    .refine((m) => m.at(-1)?.role === 'user', { message: 'The last message must be from the user' })
    .describe('The conversation so far, oldest first. Nothing is stored on the server'),
  screen: z.enum(AI_CHAT_SCREENS).optional().describe('Screen the user currently has open, for contextual help'),
  image: dataImageUrl.optional().describe('Optional photo attached to the latest message (JPEG, PNG or WebP data URL)'),
});

const label = z.string().trim().min(1).max(160);
const optionalUnit = z.preprocess((v) => (v === null || v === '' ? undefined : v), unit.optional());
const optionalLocation = z.preprocess((v) => (v === null || v === '' ? undefined : v), location.optional());
const optionalIsoDate = z.preprocess((v) => (v === '' ? null : v), isoDate.nullable().optional());
const optionalPositive = z.preprocess(
  (v) => (v === null || v === '' ? undefined : v),
  z.coerce.number().positive().max(1_000_000).optional(),
);
const optionalNonNegative = z.preprocess(
  (v) => (v === null || v === '' ? undefined : v),
  z.coerce.number().nonnegative().max(1_000_000).optional(),
);
const optionalId = z.preprocess((v) => (v === null || v === '' ? undefined : v), z.coerce.number().int().positive().optional());
const optionalIntPositive = (max: number) =>
  z.preprocess((v) => (v === null || v === '' ? undefined : v), z.coerce.number().int().positive().max(max).optional());
const optionalIntNonNegative = (max: number) =>
  z.preprocess((v) => (v === null || v === '' ? undefined : v), z.coerce.number().int().nonnegative().max(max).optional());

const recipeStepInput = z.union([
  z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .transform((text) => ({ text })),
  z.object({
    text: z.string().trim().min(1).max(1000),
    durationMinutes: optionalIntPositive(1440),
    temperatureC: optionalIntNonNegative(500),
    appliance: z.preprocess((v) => (v === null || v === '' ? undefined : v), z.string().trim().min(1).max(60).optional()),
  }),
]);

export const aiAction = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('shopping.add'),
    label,
    items: z
      .array(
        z.object({
          name: productName,
          quantity: optionalPositive.nullable(),
          unit: optionalUnit,
          nonFood: z.boolean().optional(),
        }),
      )
      .min(1)
      .max(20),
  }),
  z.object({
    type: z.literal('shopping.remove'),
    label,
    id: optionalId,
    name: z.preprocess((v) => (v === null || v === '' ? undefined : v), productName.optional()),
  }),
  z.object({
    type: z.literal('shopping.generate'),
    label,
    from: isoDate,
    to: isoDate,
    includeLowStock: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('stock.add'),
    label,
    items: z
      .array(
        z.object({
          name: productName,
          quantity: optionalPositive,
          unit: optionalUnit,
          location: optionalLocation,
          expiresOn: optionalIsoDate,
          opened: z.boolean().optional(),
          openedOn: z.preprocess((v) => (v === null || v === '' ? undefined : v), isoDate.optional()),
        }),
      )
      .min(1)
      .max(20),
  }),
  z.object({
    type: z.literal('stock.consume'),
    label,
    name: productName,
    quantity: z.coerce.number().positive().max(1_000_000),
    unit: optionalUnit,
  }),
  z.object({
    type: z.literal('stock.open'),
    label,
    id: optionalId,
    name: z.preprocess((v) => (v === null || v === '' ? undefined : v), productName.optional()),
    remaining: optionalPositive,
    shelfLifeDays: optionalIntPositive(365),
    openedOn: z.preprocess((v) => (v === null || v === '' ? undefined : v), isoDate.optional()),
  }),
  z.object({
    type: z.literal('stock.update'),
    label,
    id: optionalId,
    name: z.preprocess((v) => (v === null || v === '' ? undefined : v), productName.optional()),
    quantity: optionalNonNegative,
    location: optionalLocation,
    expiresOn: optionalIsoDate,
    openedOn: z.preprocess((v) => (v === null || v === '' ? undefined : v), isoDate.optional()),
    note: z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(200).nullable().optional()),
  }),
  z.object({
    type: z.literal('stock.freeze'),
    label,
    id: optionalId,
    name: z.preprocess((v) => (v === null || v === '' ? undefined : v), productName.optional()),
    action: z.enum(['freeze', 'thaw']).default('freeze'),
    quantity: optionalPositive,
  }),
  z.object({
    type: z.literal('stock.discard'),
    label,
    id: optionalId,
    name: z.preprocess((v) => (v === null || v === '' ? undefined : v), productName.optional()),
    quantity: optionalPositive,
    reason: z.enum(['expired', 'spoiled', 'leftover', 'other']).optional(),
  }),
  z.object({
    type: z.literal('plan.add'),
    label,
    date: isoDate,
    mealType: z.enum(MEAL_TYPES),
    recipeId: z.preprocess((v) => (v === '' ? null : v), id.nullable().optional()),
    title: z.preprocess((v) => (v === '' ? null : v), z.string().trim().min(1).max(160).nullable().optional()),
    servings: optionalIntPositive(100),
    replace: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('plan.update'),
    label,
    id: z.coerce.number().int().positive(),
    date: z.preprocess((v) => (v === null || v === '' ? undefined : v), isoDate.optional()),
    mealType: z.preprocess((v) => (v === null || v === '' ? undefined : v), z.enum(MEAL_TYPES).optional()),
    servings: optionalIntPositive(100),
  }),
  z.object({
    type: z.literal('plan.remove'),
    label,
    id: z.coerce.number().int().positive(),
  }),
  z.object({
    type: z.literal('plan.cook'),
    label,
    id: z.coerce.number().int().positive(),
  }),
  z.object({
    type: z.literal('recipe.create'),
    label,
    name: z.string().trim().min(1).max(160),
    description: z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(2000).nullable().optional()),
    servings: optionalIntPositive(100),
    prepMinutes: optionalIntNonNegative(1440),
    cookMinutes: optionalIntNonNegative(1440),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    ingredients: z
      .array(
        z.object({
          name: productName,
          quantity: optionalPositive,
          unit: optionalUnit,
          toTaste: z.boolean().optional(),
        }),
      )
      .min(1)
      .max(50),
    steps: z.array(recipeStepInput).max(50).optional(),
    plan: z
      .object({
        date: isoDate,
        mealType: z.enum(MEAL_TYPES),
        servings: optionalIntPositive(100),
        replace: z.boolean().optional(),
      })
      .nullable()
      .optional(),
  }),
]);

export type AiAction = z.infer<typeof aiAction>;
