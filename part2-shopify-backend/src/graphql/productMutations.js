// Shopify Admin GraphQL API 2026-10 Mutations

const PRODUCT_CREATE_MUTATION = `
  mutation CreateProduct($product: ProductCreateInput!) {
    productCreate(product: $product) {
      product {
        id
        title
        handle
        descriptionHtml
        status
        vendor
        productType
        tags
        variants(first: 10) {
          edges {
            node {
              id
              title
              sku
              price
              compareAtPrice
              inventoryQuantity
              inventoryItem {
                id
                tracked
              }
            }
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PRODUCT_UPDATE_MUTATION = `
  mutation UpdateProduct($product: ProductUpdateInput!) {
    productUpdate(product: $product) {
      product {
        id
        title
        handle
        descriptionHtml
        status
        vendor
        productType
        tags
        updatedAt
        variants(first: 25) {
          edges {
            node {
              id
              title
              sku
              price
              compareAtPrice
              inventoryQuantity
              inventoryItem {
                id
                tracked
              }
            }
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PRODUCT_VARIANTS_BULK_UPDATE_MUTATION = `
  mutation UpdateVariantsBulk(
    $productId: ID!
    $variants: [ProductVariantsBulkInput!]!
  ) {
    productVariantsBulkUpdate(
      productId: $productId
      variants: $variants
    ) {
      product {
        id
        title
      }
      productVariants {
        id
        title
        sku
        price
        compareAtPrice
        inventoryQuantity
        inventoryItem {
          id
          tracked
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PRODUCT_VARIANTS_BULK_CREATE_MUTATION = `
  mutation CreateVariantsBulk(
    $productId: ID!
    $variants: [ProductVariantsBulkInput!]!
  ) {
    productVariantsBulkCreate(
      productId: $productId
      variants: $variants
    ) {
      productVariants {
        id
        title
        sku
        price
        compareAtPrice
        inventoryItem {
          id
          tracked
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const INVENTORY_ACTIVATE_MUTATION = `
  mutation ActivateInventoryItem(
    $inventoryItemId: ID!
    $locationId: ID!
    $idempotentKey: String!
  ) {
    inventoryActivate(
      inventoryItemId: $inventoryItemId
      locationId: $locationId
    ) @idempotent(key: $idempotentKey) {
      inventoryLevel {
        id
        location {
          id
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

// Shopify 2026-10 inventory mutations require idempotency keys.

const INVENTORY_SET_QUANTITIES_MUTATION = `
  mutation SetInventoryQuantities(
    $input: InventorySetQuantitiesInput!
    $idempotentKey: String!
  ) {
    inventorySetQuantities(
      input: $input
    ) @idempotent(key: $idempotentKey) {
      inventoryAdjustmentGroup {
        createdAt
        reason
        changes {
          name
          delta
          quantityAfterChange
        }
      }
      userErrors {
        code
        field
        message
      }
    }
  }
`;

const INVENTORY_ADJUST_QUANTITIES_MUTATION = `
  mutation AdjustInventoryQuantities(
    $input: InventoryAdjustQuantitiesInput!
    $idempotentKey: String!
  ) {
    inventoryAdjustQuantities(
      input: $input
    ) @idempotent(key: $idempotentKey) {
      inventoryAdjustmentGroup {
        createdAt
        reason
        changes {
          name
          delta
          quantityAfterChange
        }
      }
      userErrors {
        code
        field
        message
      }
    }
  }
`;

module.exports = {
  PRODUCT_CREATE_MUTATION,
  PRODUCT_UPDATE_MUTATION,
  PRODUCT_VARIANTS_BULK_UPDATE_MUTATION,
  PRODUCT_VARIANTS_BULK_CREATE_MUTATION,
  INVENTORY_ACTIVATE_MUTATION,
  INVENTORY_SET_QUANTITIES_MUTATION,
  INVENTORY_ADJUST_QUANTITIES_MUTATION,
};