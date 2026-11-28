const express = require('express');
const { validate, connectStoreSchema } = require('../middleware/validateRequest');
const {
  requireDashboardAuth,
  requireAdminDashboardAuth,
  resolveTenantScope,
} = require('../middleware/authAndTenant');

function createStoreRoutes(storeService) {
  const router = express.Router();

  router.use(requireDashboardAuth, resolveTenantScope);

  router.post(
    '/connect',
    requireAdminDashboardAuth,
    validate(connectStoreSchema, 'body'),
    async (req, res, next) => {
      try {
        const store = await storeService.connectStore(req.body);
        res.status(201).json({
          success: true,
          data: store,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/', async (req, res, next) => {
    try {
      const stores = await storeService.listStores(req.allowedStoreIds);
      res.status(200).json({
        success: true,
        count: stores.length,
        data: stores,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createStoreRoutes };
