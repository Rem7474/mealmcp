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

export const aiAction = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('shopping.add'),
    label,
    items: z
      .array(
        z.object({
          name: productName,
          quantity: z.coerce.number().positive().max(1_000_000).nullable().optional(),
          unit: unit.optional(),
        }),
      )
      .min(1)
      .max(20),
  }),
  z.object({
    type: z.literal('stock.add'),
    label,
    items: z
      .array(
        z.object({
          name: productName,
          quantity: z.coerce.number().positive().max(1_000_000).optional(),
          unit: unit.optional(),
          location: location.optional(),
          expiresOn: isoDate.nullable().optional(),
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
    unit: unit.optional(),
  }),
  z.object({
    type: z.literal('plan.add'),
    label,
    date: isoDate,
    mealType: z.enum(MEAL_TYPES),
    recipeId: id.nullable().optional(),
    title: z.string().trim().min(1).max(160).nullable().optional(),
    servings: z.coerce.number().int().positive().max(100).optional(),
  }),
]);

export type AiAction = z.infer<typeof aiAction>;
