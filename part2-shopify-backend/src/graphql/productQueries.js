const LIST_PRODUCTS_QUERY = `
  query ListProducts($first: Int!, $after: String, $query: String) {
    products(first: $first, after: $after, query: $query, sortKey: UPDATED_AT, reverse: true) {
      pageInfo {
        hasNextPage
        hasPreviousPage
        startCursor
        endCursor
      }
      edges {
        cursor
        node {
          id
          title
          handle
          description
          descriptionHtml
          status
          vendor
          productType
          tags
          totalInventory
          createdAt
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
      }
    }
  }
`;

const GET_PRODUCT_BY_ID_QUERY = `
  query GetProductById($id: ID!) {
    product(id: $id) {
      id
      title
      handle
      description
      descriptionHtml
      status
      vendor
      productType
      tags
      totalInventory
      createdAt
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
              inventoryLevels(first: 10) {
                edges {
                  node {
                    id
                    location {
                      id
                      name
                    }
                    quantities(names: ["available", "on_hand"]) {
                      name
                      quantity
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`;

const GET_LOCATIONS_QUERY = `
  query GetActiveLocations($first: Int!) {
    locations(first: $first, includeInactive: false) {
      edges {
        node {
          id
          name
          isActive
        }
      }
    }
  }
`;

module.exports = {
  LIST_PRODUCTS_QUERY,
  GET_PRODUCT_BY_ID_QUERY,
  GET_LOCATIONS_QUERY,
};
