<?php
declare(strict_types=1);

// No phpinfo, provider payloads or credentials are ever written to HTTP output.
ini_set('display_errors', '0');
ini_set('log_errors', '1');
require_once dirname(__DIR__) . '/src/bootstrap.php';

use Triplogix\Neubox\ApiError;
use function Triplogix\Neubox\createApp;
use function Triplogix\Neubox\jsonEncode;

try {
    $localTest = PHP_SAPI === 'cli-server' && getenv('TRIPLOGIX_LOCAL_TEST') === 'true' && in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1','::1'], true);
    if (($_SERVER['HTTPS'] ?? '') !== 'on' && !$localTest) { throw new ApiError(400, 'Se requiere HTTPS'); }
    $host = strtolower($_SERVER['HTTP_HOST'] ?? '');
    if (!in_array($host, ['qa-api.triplogix.org','www.qa-api.triplogix.org'], true) && !($localTest && $host === '127.0.0.1:8765')) { throw new ApiError(423, 'Este paquete solo permite el host de QA'); }
    $headers = array_change_key_case(getallheaders(), CASE_LOWER);
    $raw = (string) file_get_contents('php://input', false, null, 0, 131073);
    $path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
    // On NEUBOX the application is /home/portalic/triplogix-qa-api, with only public/ served.
    $privateDirectory = $localTest ? (getenv('TRIPLOGIX_TEST_PRIVATE_DIRECTORY') ?: '') : dirname(__DIR__, 2) . '/triplogix-private/qa';
    $app = createApp($privateDirectory);
    [$status, $result, $responseHeaders] = $app->handle($_SERVER['REQUEST_METHOD'] ?? 'GET', $path ?: '/', $headers, $_GET, $raw);
} catch (\Throwable $error) {
    $status = $error instanceof ApiError ? $error->status : 503;
    error_log('triplogix-qa request failed status=' . $status);
    $result = ['error' => $error instanceof ApiError ? $error->getMessage() : 'Servidor de QA no disponible'];
    $responseHeaders = ['Content-Type' => 'application/json; charset=utf-8','Cache-Control' => 'no-store','X-Content-Type-Options' => 'nosniff'];
}
http_response_code($status);
foreach ($responseHeaders as $name => $value) { header($name . ': ' . $value); }
if ($status !== 204) { echo jsonEncode($result); }
