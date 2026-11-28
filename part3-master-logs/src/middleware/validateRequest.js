const { z } = require('zod');
const { ValidationError } = require('../utils/errors');

const connectStoreSchema = z.object({
  shopDomain: z
    .string()
    .trim()
    .min(4, 'shopDomain is required')
    .refine((v) => v.includes('.'), 'shopDomain must be a valid domain'),
  accessToken: z.string().trim().min(6, 'accessToken is required'),
  storeName: z.string().trim().min(1).max(120).optional(),
  webhookSecret: z.string().trim().min(6).optional(),
  webhookCallbackUrl: z
    .string()
    .trim()
    .url('webhookCallbackUrl must be a valid URL')
    .refine((v) => v.startsWith('https://'), 'Shopify webhookCallbackUrl must use https://')
    .optional(),
  apiVersion: z.string().trim().regex(/^\d{4}-\d{2}$/, 'apiVersion must be YYYY-MM').optional(),
});

const activityFilterSchema = z.object({
  storeId: z.string().uuid().optional(),
  resourceType: z
    .enum([
      'product',
      'collection',
      'discount',
      'theme',
      'page',
      'blog',
      'navigation',
      'store_settings',
      'staff',
      'app',
    ])
    .optional(),
  action: z
    .enum(['created', 'updated', 'deleted', 'published', 'activated', 'deactivated'])
    .optional(),
  actorType: z.enum(['human', 'app', 'api', 'deployment', 'unknown']).optional(),
  startDate: z.string().datetime({ offset: true }).optional().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()),
  endDate: z.string().datetime({ offset: true }).optional().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const uuidParamSchema = z.object({
  id: z.string().uuid('Invalid activity UUID'),
});

function validate(schema, source = 'body') {
  return (req, _res, next) => {
    // Strip empty strings from query params so optional filters behave cleanly
    const rawTarget =
      source === 'query'
        ? Object.fromEntries(
            Object.entries(req.query || {}).filter(([, v]) => v !== '' && v !== undefined)
          )
        : req[source];

    const parsed = schema.safeParse(rawTarget);
    if (!parsed.success) {
      const details = parsed.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      }));
      return next(new ValidationError('Request validation failed', details));
    }

    req[source] = parsed.data;
    return next();
  };
}

module.exports = {
  validate,
  connectStoreSchema,
  activityFilterSchema,
  uuidParamSchema,
};
