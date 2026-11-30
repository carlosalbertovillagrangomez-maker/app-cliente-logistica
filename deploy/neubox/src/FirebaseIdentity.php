<?php
declare(strict_types=1);
namespace Triplogix\Neubox;

final class FirebaseIdentity
{
    public function __construct(private readonly Transport $http, private readonly Credentials $credentials, private readonly Config $config) {}
    public function verify(string $authorization): array
    {
        requireThat(str_starts_with($authorization, 'Bearer ') && strlen($authorization) <= 16384, 401, 'Se requiere Firebase Authentication');
        $parts = explode('.', substr($authorization, 7));
        requireThat(count($parts) === 3, 401, 'Token inválido');
        $header = jsonObject(unbase64url($parts[0])); $claims = jsonObject(unbase64url($parts[1])); $now = time();
        requireThat(($header['alg'] ?? '') === 'RS256' && is_string($header['kid'] ?? null) &&
            ($claims['aud'] ?? '') === Config::PROJECT && ($claims['iss'] ?? '') === 'https://securetoken.google.com/' . Config::PROJECT &&
            is_string($claims['sub'] ?? null) && strlen($claims['sub']) > 0 && strlen($claims['sub']) <= 128 &&
            is_int($claims['exp'] ?? null) && $claims['exp'] > $now &&
            is_int($claims['iat'] ?? null) && $claims['iat'] <= $now && $claims['iat'] > 0 && $claims['iat'] < $claims['exp'] &&
            is_int($claims['auth_time'] ?? null) && $claims['auth_time'] > 0 && $claims['auth_time'] <= $now &&
            empty($claims['firebase']['tenant']), 401, 'Token Firebase vencido o incorrecto');
        $certs = $this->certificates();
        $cert = $certs[$header['kid']] ?? '';
        requireThat(is_string($cert) && $cert !== '' && openssl_verify($parts[0] . '.' . $parts[1], unbase64url($parts[2]), $cert, OPENSSL_ALGO_SHA256) === 1, 401, 'Firma Firebase incorrecta');
        requireThat(($claims['email_verified'] ?? false) === true && is_string($claims['email'] ?? null), 403, 'Confirma primero el correo en Firebase');
        // Check current account state: a valid signature alone does not detect disabled/revoked users.
        $response = $this->http->send('POST', 'https://identitytoolkit.googleapis.com/v1/projects/' . Config::PROJECT . '/accounts:lookup',
            ['Authorization: Bearer ' . $this->credentials->token(), 'Content-Type: application/json'], jsonEncode(['localId' => [$claims['sub']]]));
        requireThat($response['status'] === 200, 503, 'No se pudo comprobar el estado actual de la identidad');
        $account = jsonObject($response['body'])['users'][0] ?? [];
        requireThat(($account['localId'] ?? '') === $claims['sub'] && ($account['disabled'] ?? false) !== true &&
            ($account['emailVerified'] ?? false) === true && strtolower($account['email'] ?? '') === strtolower($claims['email']) &&
            $claims['auth_time'] >= (int) ($account['validSince'] ?? 0), 401, 'Identidad revocada, suspendida o modificada');
        $currentClaims = json_decode($account['customAttributes'] ?? '{}', true);
        return ['uid' => safeId($claims['sub']), 'email' => strtolower($claims['email']), 'emailVerified' => true,
            'admin' => ($claims['admin'] ?? false) === true && ($currentClaims['admin'] ?? false) === true];
    }
    private function certificates(): array
    {
        $path = $this->config->privatePath('firebase-certs.json'); $cached = null;
        if (is_file($path) && !is_link($path)) { $cached = json_decode((string) file_get_contents($path), true); }
        if (is_array($cached) && ($cached['expires'] ?? 0) > time()) { return $cached['certs']; }
        $response = $this->http->send('GET', 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
        requireThat($response['status'] === 200, 503, 'Certificados Firebase no disponibles');
        $certs = jsonObject($response['body']);
        preg_match('/max-age=(\d+)/', $response['headers']['cache-control'] ?? '', $matches);
        $ttl = min(3600, (int) ($matches[1] ?? 0));
        if ($ttl > 0 && is_dir($this->config->privateDirectory)) { writePrivate($path, jsonEncode(['expires' => time() + $ttl, 'certs' => $certs])); }
        return $certs;
    }
}
