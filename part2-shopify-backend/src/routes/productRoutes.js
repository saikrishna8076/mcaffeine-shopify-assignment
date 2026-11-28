const express = require('express');
const {
  validate,
  listProductsQuerySchema,
  createProductSchema,
  updateProductSchema,
} = require('../middleware/validateRequest');

function createProductRoutes(productService) {
  const router = express.Router();

  router.get('/', validate(listProductsQuerySchema, 'query'), async (req, res, next) => {
    try {
      const result = await productService.listProducts(req.query);
      res.status(200).json({
        success: true,
        data: result.products,
        pageInfo: result.pageInfo,
        meta: {
          count: result.products.length,
          throttleStatus: result.throttleStatus,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', validate(createProductSchema, 'body'), async (req, res, next) => {
    try {
      const result = await productService.createProduct(req.body);
      res.status(201).json({
        success: true,
        data: result.product,
        ...(result.inventory ? { inventory: result.inventory } : {}),
      });
    } catch (err) {
      next(err);
    }
  });

  router.put('/:id', validate(updateProductSchema, 'body'), async (req, res, next) => {
    try {
      const result = await productService.updateProduct(req.params.id, req.body);
      res.status(200).json({
        success: true,
        data: result.product,
        ...(result.inventory ? { inventory: result.inventory } : {}),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createProductRoutes };
