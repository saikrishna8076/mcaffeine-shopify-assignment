class AppError extends Error {
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR', details = null) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

class ValidationError extends AppError {
  constructor(message, details = null) {
    super(message, 400, 'VALIDATION_ERROR', details);
  }
}

class ConfigurationError extends AppError {
  constructor(message) {
    super(message, 503, 'CONFIGURATION_ERROR');
  }
}

class ShopifyApiError extends AppError {
  constructor(message, statusCode = 502, details = null) {
    super(message, statusCode, 'SHOPIFY_API_ERROR', details);
  }
}

class ShopifyGraphQLError extends AppError {
  constructor(message, errors = []) {
    super(message, 502, 'SHOPIFY_GRAPHQL_ERROR', errors);
  }
}

class ShopifyUserError extends AppError {
  constructor(message, userErrors = []) {
    super(message, 422, 'SHOPIFY_USER_ERROR', userErrors);
  }
}

class WebhookVerificationError extends AppError {
  constructor(message = 'Invalid Shopify webhook signature') {
    super(message, 401, 'WEBHOOK_VERIFICATION_FAILED');
  }
}

module.exports = {
  AppError,
  ValidationError,
  ConfigurationError,
  ShopifyApiError,
  ShopifyGraphQLError,
  ShopifyUserError,
  WebhookVerificationError,
};
