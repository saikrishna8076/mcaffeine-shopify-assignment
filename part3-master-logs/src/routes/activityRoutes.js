const express = require('express');
const {
  validate,
  activityFilterSchema,
  uuidParamSchema,
} = require('../middleware/validateRequest');
const { requireDashboardAuth, resolveTenantScope } = require('../middleware/authAndTenant');

function createActivityRoutes(activityService) {
  const router = express.Router();

  router.use(requireDashboardAuth, resolveTenantScope);

  router.get('/', validate(activityFilterSchema, 'query'), async (req, res, next) => {
    try {
      const result = await activityService.listActivities(req.query, req.allowedStoreIds);
      res.status(200).json({
        success: true,
        data: result.items,
        pagination: result.pagination,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/summary', validate(activityFilterSchema, 'query'), async (req, res, next) => {
    try {
      const summary = await activityService.getSummary(req.query, req.allowedStoreIds);
      res.status(200).json({
        success: true,
        data: summary,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/export', validate(activityFilterSchema, 'query'), async (req, res, next) => {
    try {
      const csv = await activityService.exportCsv(req.query, req.allowedStoreIds);
      const filename = `shopify-master-logs-${new Date().toISOString().slice(0, 10)}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.status(200).send(csv);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', validate(uuidParamSchema, 'params'), async (req, res, next) => {
    try {
      const activity = await activityService.getActivityById(req.params.id, req.allowedStoreIds);
      res.status(200).json({
        success: true,
        data: activity,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createActivityRoutes };
