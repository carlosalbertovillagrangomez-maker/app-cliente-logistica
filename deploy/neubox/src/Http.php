<?php
declare(strict_types=1);
namespace Triplogix\Neubox;

interface Transport { public function send(string $method, string $url, array $headers = [], ?string $body = null): array; }

final class CurlTransport implements Transport
{
    public function send(string $method, string $url, array $headers = [], ?string $body = null): array
    {
        $host = parse_url($url, PHP_URL_HOST);
        requireThat(parse_url($url, PHP_URL_SCHEME) === 'https' && in_array($host, [
            'api.stripe.com', 'www.googleapis.com', 'firestore.googleapis.com', 'identitytoolkit.googleapis.com'
        ], true) && parse_url($url, PHP_URL_USER) === null && parse_url($url, PHP_URL_PORT) === null, 500, 'Destino HTTPS no permitido');
        $handle = curl_init($url);
        $responseBody = ''; $responseHeaders = [];
        curl_setopt_array($handle, [
            CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $headers,
            CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 12, CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_HEADERFUNCTION => static function ($ch, string $line) use (&$responseHeaders): int {
                if (str_contains($line, ':')) { [$key, $value] = explode(':', $line, 2); $responseHeaders[strtolower(trim($key))] = trim($value); }
                return strlen($line);
            },
            CURLOPT_WRITEFUNCTION => static function ($ch, string $chunk) use (&$responseBody): int {
                if (strlen($responseBody) + strlen($chunk) > 1048576) { return 0; }
                $responseBody .= $chunk; return strlen($chunk);
            }
        ]);
        if ($body !== null) { curl_setopt($handle, CURLOPT_POSTFIELDS, $body); }
        try {
            $ok = curl_exec($handle);
            requireThat($ok !== false, 503, 'No se pudo completar la conexión HTTPS');
            return ['status' => curl_getinfo($handle, CURLINFO_RESPONSE_CODE), 'headers' => $responseHeaders, 'body' => $responseBody];
        } finally { curl_close($handle); }
    }
}

interface Credentials { public function token(): string; }

/** Short-lived QA credential only. No Vercel OIDC reuse and no permanent keys. */
final class TemporaryGoogleToken implements Credentials
{
    public function __construct(private readonly Config $config) {}
    public function token(): string
    {
        $path = $this->config->privatePath('google-token.json');
        requireThat(is_file($path) && !is_link($path) && (fileperms($path) & 0077) === 0, 503, 'Credencial temporal de Google no disponible');
        $value = jsonObject((string) file_get_contents($path));
        $issued = $value['issued_at'] ?? 0; $expires = $value['expires_at'] ?? 0;
        requireThat(($value['project_id'] ?? '') === Config::PROJECT && ($value['service_account'] ?? '') === Config::ACCOUNT &&
            is_int($issued) && is_int($expires) && $issued <= time() && $expires > time() + 15 &&
            $expires > $issued && $expires - $issued <= 900 && is_string($value['access_token'] ?? null) &&
            preg_match('/^[A-Za-z0-9._~-]{20,8192}$/D', $value['access_token']) === 1,
            503, 'Credencial temporal de Google vencida o incompatible');
        return $value['access_token'];
    }
}
