const { z } = require('zod');
const { ValidationError } = require('../utils/errors');

const STATUS_VALUES = ['ACTIVE', 'ARCHIVED', 'DRAFT'];

const listProductsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().trim().min(1).optional(),
  status: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .refine((s) => STATUS_VALUES.includes(s), {
      message: `status must be one of: ${STATUS_VALUES.join(', ')}`,
    })
    .optional(),
  search: z.string().trim().min(1).max(120).optional(),
});

const variantInputSchema = z.object({
  price: z.union([z.string(), z.number()]).refine((v) => !Number.isNaN(Number(v)) && Number(v) >= 0, {
    message: 'Variant price must be a non-negative number',
  }),
  compareAtPrice: z
    .union([z.string(), z.number()])
    .refine((v) => !Number.isNaN(Number(v)) && Number(v) >= 0, {
      message: 'compareAtPrice must be a non-negative number',
    })
    .optional(),
  sku: z.string().trim().max(120).optional(),
  tracked: z.boolean().optional(),
});

const createProductSchema = z.object({
  title: z.string().trim().min(1, 'title is required').max(255),
  description: z.string().optional(),
  descriptionHtml: z.string().optional(),
  vendor: z.string().trim().max(255).optional(),
  productType: z.string().trim().max(255).optional(),
  status: z.enum(['ACTIVE', 'ARCHIVED', 'DRAFT']).default('DRAFT'),
  tags: z.array(z.string().trim().min(1)).optional(),
  price: z
    .union([z.string(), z.number()])
    .refine((v) => !Number.isNaN(Number(v)) && Number(v) >= 0, {
      message: 'price must be a non-negative number',
    })
    .optional(),
  compareAtPrice: z
    .union([z.string(), z.number()])
    .refine((v) => !Number.isNaN(Number(v)) && Number(v) >= 0, {
      message: 'compareAtPrice must be a non-negative number',
    })
    .optional(),
  sku: z.string().trim().max(120).optional(),
  inventoryQuantity: z.number().int().min(0).optional(),
  locationId: z.string().trim().min(1).optional(),
  inventoryReason: z.string().trim().min(1).max(64).optional(),
  variants: z.array(variantInputSchema).optional(),
});

const updateProductSchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    description: z.string().optional(),
    descriptionHtml: z.string().optional(),
    vendor: z.string().trim().max(255).optional(),
    productType: z.string().trim().max(255).optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED', 'DRAFT']).optional(),
    tags: z.array(z.string().trim().min(1)).optional(),
    variantId: z.string().trim().min(1).optional(),
    price: z
      .union([z.string(), z.number()])
      .refine((v) => !Number.isNaN(Number(v)) && Number(v) >= 0, {
        message: 'price must be a non-negative number',
      })
      .optional(),
    compareAtPrice: z
      .union([z.string(), z.number(), z.null()])
      .refine((v) => v === null || (!Number.isNaN(Number(v)) && Number(v) >= 0), {
        message: 'compareAtPrice must be null or a non-negative number',
      })
      .optional(),
    sku: z.string().trim().max(120).optional(),
    inventoryQuantity: z.number().int().min(0).optional(),
    inventoryDelta: z.number().int().optional(),
    changeFromQuantity: z.number().int().nullable().optional(),
    locationId: z.string().trim().min(1).optional(),
    inventoryReason: z.string().trim().min(1).max(64).optional(),
  })
  .refine(
    (data) => !(data.inventoryQuantity !== undefined && data.inventoryDelta !== undefined),
    {
      message: 'Provide either inventoryQuantity (absolute set) or inventoryDelta (relative adjust), not both',
    }
  )
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one updatable field is required',
  });

const productWebhookPayloadSchema = z.object({
  id: z.union([z.number(), z.string()]),
  title: z.string().min(1),
  admin_graphql_api_id: z.string().optional(),
  status: z.string().optional(),
  vendor: z.string().nullable().optional(),
  updated_at: z.string().optional(),
  variants: z.array(z.record(z.any())).optional(),
});

function validate(schema, source = 'body') {
  return (req, res, next) => {
    const parsed = schema.safeParse(req[source]);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      }));
      return next(new ValidationError('Request validation failed', issues));
    }
    req[source] = parsed.data;
    return next();
  };
}

module.exports = {
  validate,
  listProductsQuerySchema,
  createProductSchema,
  updateProductSchema,
  productWebhookPayloadSchema,
};
