<?php
declare(strict_types=1);
namespace Triplogix\Neubox;

final class ApiError extends \RuntimeException
{
    public function __construct(public readonly int $status, string $message) { parent::__construct($message); }
}

function requireThat(bool $condition, int $status, string $message): void
{
    if (!$condition) { throw new ApiError($status, $message); }
}

function safeId(mixed $value, string $prefix = ''): string
{
    requireThat(is_string($value) && preg_match('/^[A-Za-z0-9_-]{1,160}$/D', $value) === 1, 400, 'Identificador inválido');
    requireThat($prefix === '' || str_starts_with($value, $prefix), 400, 'Identificador de proveedor inválido');
    return $value;
}

function cents(mixed $value, int $minimum = 0): int
{
    // Bounds also keep multiplication by basis points within signed 64-bit integers.
    requireThat(is_int($value) && $value >= $minimum && $value <= 99999999, 400, 'Importe de centavos inválido');
    return $value;
}

function jsonEncode(mixed $value): string { return json_encode($value, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); }
function jsonObject(string $value): array
{
    try { $decoded = json_decode($value, true, 32, JSON_THROW_ON_ERROR); }
    catch (\JsonException) { throw new ApiError(400, 'JSON inválido'); }
    requireThat(is_array($decoded) && str_starts_with(ltrim($value), '{'), 400, 'Se requiere un objeto JSON');
    return $decoded;
}
function base64url(string $value): string { return rtrim(strtr(base64_encode($value), '+/', '-_'), '='); }
function unbase64url(string $value): string
{
    requireThat(preg_match('/^[A-Za-z0-9_-]+$/D', $value) === 1, 401, 'Codificación inválida');
    $decoded = base64_decode(strtr($value, '-_', '+/'), true);
    requireThat(is_string($decoded) && base64url($decoded) === $value, 401, 'Codificación inválida');
    return $decoded;
}
function timestamp(): string { return gmdate('Y-m-d\TH:i:s\Z'); }

function writePrivate(string $path, string $contents): void
{
    requireThat(!is_link($path) && is_dir(dirname($path)) && is_writable(dirname($path)), 503, 'Almacenamiento privado no disponible');
    $previous = umask(0077);
    try {
        $temporary = tempnam(dirname($path), '.tlx-');
        requireThat(is_string($temporary), 503, 'Almacenamiento privado no disponible');
        try {
            requireThat(file_put_contents($temporary, $contents, LOCK_EX) !== false && chmod($temporary, 0600) && rename($temporary, $path), 503, 'Almacenamiento privado no disponible');
        } finally { if (is_file($temporary)) { unlink($temporary); } }
    } finally { umask($previous); }
}
