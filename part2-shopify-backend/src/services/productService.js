const crypto = require("crypto");
const { getConfig } = require("../config/env");
const { ShopifyGraphQLClient } = require("./shopifyClient");
const {
  LIST_PRODUCTS_QUERY,
  GET_PRODUCT_BY_ID_QUERY,
  GET_LOCATIONS_QUERY,
} = require("../graphql/productQueries");
const {
  PRODUCT_CREATE_MUTATION,
  PRODUCT_UPDATE_MUTATION,
  PRODUCT_VARIANTS_BULK_UPDATE_MUTATION,
  PRODUCT_VARIANTS_BULK_CREATE_MUTATION,
  INVENTORY_ACTIVATE_MUTATION,
  INVENTORY_SET_QUANTITIES_MUTATION,
  INVENTORY_ADJUST_QUANTITIES_MUTATION,
} = require("../graphql/productMutations");
const { AppError, ShopifyUserError } = require("../utils/errors");

function normalizeGid(idOrNumeric, resourceType = "Product") {
  const str = String(idOrNumeric).trim();
  if (str.startsWith("gid://shopify/")) return str;
  return `gid://shopify/${resourceType}/${str}`;
}

function assertNoUserErrors(operationName, result) {
  if (result?.userErrors?.length > 0) {
    const summary = result.userErrors.map((e) => e.message).join("; ");
    throw new ShopifyUserError(
      `${operationName} failed: ${summary}`,
      result.userErrors,
    );
  }
}

function formatProductNode(node) {
  if (!node) return null;

  const variants = (node.variants?.edges || []).map(({ node: v }) => ({
    id: v.id,
    title: v.title,
    sku: v.sku || null,
    price: v.price,
    compareAtPrice: v.compareAtPrice || null,
    inventoryQuantity: v.inventoryQuantity ?? null,
    inventoryItemId: v.inventoryItem?.id || null,
    tracked: v.inventoryItem?.tracked ?? null,
  }));

  return {
    id: node.id,
    title: node.title,
    handle: node.handle,
    description: node.description,
    descriptionHtml: node.descriptionHtml,
    status: node.status,
    vendor: node.vendor,
    productType: node.productType,
    tags: node.tags || [],
    totalInventory: node.totalInventory ?? null,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    variants,
  };
}

class ProductService {
  constructor(client = new ShopifyGraphQLClient()) {
    this.client = client;
  }

  async listProducts({
    limit = 20,
    cursor = null,
    status = null,
    search = null,
  } = {}) {
    const queryParts = [];

    if (status) {
      queryParts.push(`status:${status.toUpperCase()}`);
    }

    if (search) {
      queryParts.push(search.trim());
    }

    const filterQuery =
      queryParts.length > 0 ? queryParts.join(" AND ") : null;

    const { data, extensions } = await this.client.execute(
      LIST_PRODUCTS_QUERY,
      {
        first: limit,
        after: cursor || null,
        query: filterQuery,
      },
    );

    const connection = data.products;

    const items = (connection.edges || []).map((edge) => ({
      cursor: edge.cursor,
      ...formatProductNode(edge.node),
    }));

    return {
      products: items,
      pageInfo: connection.pageInfo,
      throttleStatus: extensions?.cost?.throttleStatus || null,
    };
  }

  async resolveLocationId(requestedLocationId) {
    if (requestedLocationId) {
      return normalizeGid(requestedLocationId, "Location");
    }

    const config = getConfig();

    if (config.shopify.defaultLocationId) {
      return normalizeGid(
        config.shopify.defaultLocationId,
        "Location",
      );
    }

    const { data } = await this.client.execute(
      GET_LOCATIONS_QUERY,
      {
        first: 5,
      },
    );

    const active = (data.locations?.edges || [])
      .map((e) => e.node)
      .find((loc) => loc.isActive);

    if (!active) {
      throw new AppError(
        "No active Shopify location found for inventory operations",
        422,
        "LOCATION_NOT_FOUND",
      );
    }

    return active.id;
  }

  async setInventoryQuantity({
    inventoryItemId,
    locationId,
    quantity,
    changeFromQuantity = null,
    reason = "correction",
    activateFirst = false,
  }) {
    const resolvedLocationId =
      await this.resolveLocationId(locationId);

    const resolvedInventoryItemId = normalizeGid(
      inventoryItemId,
      "InventoryItem",
    );

    if (activateFirst) {
      const { data: activateData } = await this.client.execute(
        INVENTORY_ACTIVATE_MUTATION,
        { idempotentKey: crypto.randomUUID(),
          inventoryItemId: resolvedInventoryItemId,
          locationId: resolvedLocationId,
        },
      );

      assertNoUserErrors(
        "inventoryActivate",
        activateData.inventoryActivate,
      );
    }

    const idempotentKey = crypto.randomUUID();

    const { data } = await this.client.execute(
      INVENTORY_SET_QUANTITIES_MUTATION,
      {
        idempotentKey,
        input: {
          name: "available",
          reason,
          quantities: [
            {
              inventoryItemId: resolvedInventoryItemId,
              locationId: resolvedLocationId,
              quantity,
              changeFromQuantity,
            },
          ],
        },
      },
    );

    assertNoUserErrors(
      "inventorySetQuantities",
      data.inventorySetQuantities,
    );

    return {
      locationId: resolvedLocationId,
      inventoryItemId: resolvedInventoryItemId,
      adjustmentGroup:
        data.inventorySetQuantities.inventoryAdjustmentGroup,
    };
  }

  async adjustInventoryQuantity({
    inventoryItemId,
    locationId,
    delta,
    changeFromQuantity = null,
    reason = "correction",
  }) {
    const resolvedLocationId =
      await this.resolveLocationId(locationId);

    const resolvedInventoryItemId = normalizeGid(
      inventoryItemId,
      "InventoryItem",
    );

    const idempotentKey = crypto.randomUUID();

    const { data } = await this.client.execute(
      INVENTORY_ADJUST_QUANTITIES_MUTATION,
      {
        idempotentKey,
        input: {
          name: "available",
          reason,
          changes: [
            {
              inventoryItemId: resolvedInventoryItemId,
              locationId: resolvedLocationId,
              delta,
              changeFromQuantity,
            },
          ],
        },
      },
    );

    assertNoUserErrors(
      "inventoryAdjustQuantities",
      data.inventoryAdjustQuantities,
    );

    return {
      locationId: resolvedLocationId,
      inventoryItemId: resolvedInventoryItemId,
      adjustmentGroup:
        data.inventoryAdjustQuantities.inventoryAdjustmentGroup,
    };
  }

  async createProduct(input) {
    const productInput = {
      title: input.title,

      ...(input.descriptionHtml !== undefined && {
        descriptionHtml: input.descriptionHtml,
      }),

      ...(input.description !== undefined &&
        input.descriptionHtml === undefined && {
          descriptionHtml: input.description,
        }),

      ...(input.vendor !== undefined && {
        vendor: input.vendor,
      }),

      ...(input.productType !== undefined && {
        productType: input.productType,
      }),

      ...(input.status !== undefined && {
        status: input.status,
      }),

      ...(input.tags !== undefined && {
        tags: input.tags,
      }),
    };

    const { data: createData } = await this.client.execute(
      PRODUCT_CREATE_MUTATION,
      {
        product: productInput,
      },
    );

    assertNoUserErrors(
      "productCreate",
      createData.productCreate,
    );

    let product = createData.productCreate.product;

    const defaultVariant =
      product.variants?.edges?.[0]?.node;

    let inventoryResult = null;

    // Configure default variant pricing, SKU and tracking.
    const hasVariantFields =
      input.price !== undefined ||
      input.compareAtPrice !== undefined ||
      input.sku !== undefined ||
      input.inventoryQuantity !== undefined;

    if (defaultVariant && hasVariantFields) {
      const variantUpdate = {
        id: defaultVariant.id,

        ...(input.price !== undefined && {
          price: String(input.price),
        }),

        ...(input.compareAtPrice !== undefined && {
          compareAtPrice: String(input.compareAtPrice),
        }),

        inventoryItem: {
          ...(input.sku !== undefined && {
            sku: input.sku,
          }),

          ...(input.inventoryQuantity !== undefined && {
            tracked: true,
          }),
        },
      };

      const { data: bulkData } = await this.client.execute(
        PRODUCT_VARIANTS_BULK_UPDATE_MUTATION,
        {
          productId: product.id,
          variants: [variantUpdate],
        },
      );

      assertNoUserErrors(
        "productVariantsBulkUpdate",
        bulkData.productVariantsBulkUpdate,
      );

      const updatedVariants =
        bulkData.productVariantsBulkUpdate.productVariants || [];

      if (updatedVariants.length > 0) {
        product = {
          ...product,
          variants: {
            edges: updatedVariants.map((node) => ({
              node,
            })),
          },
        };
      }
    }

    // Create additional variants if supplied.
    if (Array.isArray(input.variants) && input.variants.length > 0) {
      const bulkCreateInputs = input.variants.map((v) => ({
        price: String(v.price),

        ...(v.compareAtPrice !== undefined && {
          compareAtPrice: String(v.compareAtPrice),
        }),

        inventoryItem: {
          ...(v.sku !== undefined && {
            sku: v.sku,
          }),

          tracked: v.tracked !== undefined ? v.tracked : true,
        },
      }));

      const { data: createdVarsData } =
        await this.client.execute(
          PRODUCT_VARIANTS_BULK_CREATE_MUTATION,
          {
            productId: product.id,
            variants: bulkCreateInputs,
          },
        );

      assertNoUserErrors(
        "productVariantsBulkCreate",
        createdVarsData.productVariantsBulkCreate,
      );
    }

    // Set initial inventory using dedicated Inventory APIs.
    const targetInventoryItemId =
      product.variants?.edges?.[0]?.node?.inventoryItem?.id;

    if (
      input.inventoryQuantity !== undefined &&
      targetInventoryItemId
    ) {
      inventoryResult = await this.setInventoryQuantity({
        inventoryItemId: targetInventoryItemId,
        locationId: input.locationId,
        quantity: input.inventoryQuantity,
        changeFromQuantity: null,
        reason: input.inventoryReason || "correction",
        activateFirst: true,
      });
    }

    // Fetch updated product after inventory changes.
    if (inventoryResult) {
      const { data: refreshedData } = await this.client.execute(
        GET_PRODUCT_BY_ID_QUERY,
        {
          id: product.id,
        },
      );

      product = refreshedData.product || product;
    }

    return {
      product: formatProductNode(product),
      inventory: inventoryResult,
    };
  }

  async updateProduct(idOrGid, input) {
    const productId = normalizeGid(idOrGid, "Product");

    const { data: existingData } = await this.client.execute(
      GET_PRODUCT_BY_ID_QUERY,
      {
        id: productId,
      },
    );

    if (!existingData.product) {
      throw new AppError(
        `Product not found: ${productId}`,
        404,
        "PRODUCT_NOT_FOUND",
      );
    }

    let latestProduct = existingData.product;

    // 1. Update core product attributes if provided.
    const hasProductFields =
      input.title !== undefined ||
      input.descriptionHtml !== undefined ||
      input.description !== undefined ||
      input.vendor !== undefined ||
      input.productType !== undefined ||
      input.status !== undefined ||
      input.tags !== undefined;

    if (hasProductFields) {
      const productUpdateInput = {
        id: productId,

        ...(input.title !== undefined && {
          title: input.title,
        }),

        ...(input.descriptionHtml !== undefined && {
          descriptionHtml: input.descriptionHtml,
        }),

        ...(input.description !== undefined &&
          input.descriptionHtml === undefined && {
            descriptionHtml: input.description,
          }),

        ...(input.vendor !== undefined && {
          vendor: input.vendor,
        }),

        ...(input.productType !== undefined && {
          productType: input.productType,
        }),

        ...(input.status !== undefined && {
          status: input.status,
        }),

        ...(input.tags !== undefined && {
          tags: input.tags,
        }),
      };

      const { data: updateData } = await this.client.execute(
        PRODUCT_UPDATE_MUTATION,
        {
          product: productUpdateInput,
        },
      );

      assertNoUserErrors(
        "productUpdate",
        updateData.productUpdate,
      );

      latestProduct = updateData.productUpdate.product;
    }

    // 2. Update variant pricing, SKU and inventory tracking.
    const variants =
      latestProduct.variants?.edges?.map((e) => e.node) || [];

    const targetVariant = input.variantId
      ? variants.find(
          (v) =>
            v.id === normalizeGid(
              input.variantId,
              "ProductVariant",
            ),
        )
      : variants[0];

    if (
      !targetVariant &&
      (
        input.price !== undefined ||
        input.compareAtPrice !== undefined ||
        input.sku !== undefined ||
        input.inventoryQuantity !== undefined ||
        input.inventoryDelta !== undefined
      )
    ) {
      throw new AppError(
        "Target variant not found on product",
        404,
        "VARIANT_NOT_FOUND",
      );
    }

    if (
      targetVariant &&
      (
        input.price !== undefined ||
        input.compareAtPrice !== undefined ||
        input.sku !== undefined ||
        input.inventoryQuantity !== undefined ||
        input.inventoryDelta !== undefined
      )
    ) {
      const variantPatch = {
        id: targetVariant.id,

        ...(input.price !== undefined && {
          price: String(input.price),
        }),

        ...(input.compareAtPrice !== undefined && {
          compareAtPrice:
            input.compareAtPrice === null
              ? null
              : String(input.compareAtPrice),
        }),

        ...(
          (
            input.sku !== undefined ||
            input.inventoryQuantity !== undefined ||
            input.inventoryDelta !== undefined
          ) && {
            inventoryItem: {
              ...(input.sku !== undefined && {
                sku: input.sku,
              }),

              ...(
                (
                  input.inventoryQuantity !== undefined ||
                  input.inventoryDelta !== undefined
                ) && {
                  tracked: true,
                }
              ),
            },
          }
        ),
      };

      const { data: bulkUpdateData } =
        await this.client.execute(
          PRODUCT_VARIANTS_BULK_UPDATE_MUTATION,
          {
            productId,
            variants: [variantPatch],
          },
        );

      assertNoUserErrors(
        "productVariantsBulkUpdate",
        bulkUpdateData.productVariantsBulkUpdate,
      );

      const updatedList =
        bulkUpdateData.productVariantsBulkUpdate.productVariants || [];

      if (updatedList.length > 0) {
        latestProduct = {
          ...latestProduct,
          variants: {
            edges: updatedList.map((node) => ({
              node,
            })),
          },
        };
      }
    }

    // 3. Update inventory using dedicated Inventory APIs.
    let inventoryResult = null;

    if (
      targetVariant?.inventoryItem?.id &&
      (
        input.inventoryQuantity !== undefined ||
        input.inventoryDelta !== undefined
      )
    ) {
      const resolvedLocationId =
        await this.resolveLocationId(input.locationId);

      // Find current available quantity for Compare-And-Swap.
      const origVariant = existingData.product.variants?.edges
        ?.map((e) => e.node)
        .find((v) => v.id === targetVariant.id);

      const levelAtLocation =
        origVariant?.inventoryItem?.inventoryLevels?.edges
          ?.map((e) => e.node)
          .find(
            (lvl) => lvl.location?.id === resolvedLocationId,
          );

      const currentAvailable =
        levelAtLocation?.quantities?.find(
          (q) => q.name === "available",
        )?.quantity ?? null;

      const changeFromQuantity =
        input.changeFromQuantity !== undefined
          ? input.changeFromQuantity
          : currentAvailable;

      if (input.inventoryQuantity !== undefined) {
        inventoryResult = await this.setInventoryQuantity({
          inventoryItemId: targetVariant.inventoryItem.id,
          locationId: resolvedLocationId,
          quantity: input.inventoryQuantity,
          changeFromQuantity,
          reason: input.inventoryReason || "correction",
        });
      } else if (input.inventoryDelta !== undefined) {
        inventoryResult = await this.adjustInventoryQuantity({
          inventoryItemId: targetVariant.inventoryItem.id,
          locationId: resolvedLocationId,
          delta: input.inventoryDelta,
          changeFromQuantity,
          reason: input.inventoryReason || "correction",
        });
      }
    }

    // Fetch updated product after inventory changes.
    if (inventoryResult) {
      const { data: refreshedData } = await this.client.execute(
        GET_PRODUCT_BY_ID_QUERY,
        {
          id: productId,
        },
      );

      latestProduct = refreshedData.product || latestProduct;
    }

    return {
      product: formatProductNode(latestProduct),
      inventory: inventoryResult,
    };
  }
}

module.exports = {
  ProductService,
  normalizeGid,
  formatProductNode,
};
