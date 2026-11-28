const http = require('http');

http.createServer((req, res) => {
  if (
    req.method !== 'POST' ||
    req.url !== '/api/webhooks/shopify'
  ) {
    res.writeHead(404);
    return res.end('Not found');
  }

  const proxy = http.request({
    hostname: '127.0.0.1',
    port: 3002,
    path: '/api/webhooks/shopify',
    method: 'POST',
    headers: req.headers
  }, upstream => {
    res.writeHead(upstream.statusCode, upstream.headers);
    upstream.pipe(res);
  });

  proxy.on('error', () => {
    res.writeHead(502);
    res.end('Backend unavailable');
  });

  req.pipe(proxy);
}).listen(3003, '127.0.0.1', () => {
  console.log('Webhook proxy running on port 3003');
});