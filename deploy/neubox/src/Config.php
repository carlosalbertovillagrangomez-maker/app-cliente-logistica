<?php
declare(strict_types=1);
namespace Triplogix\Neubox;

final class Config
{
    public const PROJECT = 'triplogix-auth-staging';
    public const ACCOUNT = 'triplogix-staging-backend@triplogix-auth-staging.iam.gserviceaccount.com';
    public const RELEASE = 'neubox-qa-2026-11-29-v2';
    public function __construct(public readonly array $values, public readonly string $privateDirectory)
    {
        requireThat(($values['environment'] ?? 'qa') === 'qa', 423, 'Este paquete solo permite QA');
        requireThat(($values['firebaseProjectId'] ?? self::PROJECT) === self::PROJECT, 423, 'Solo Firebase staging está permitido');
        foreach (['stripeSecretKey' => 'sk_test_', 'stripePublishableKey' => 'pk_test_'] as $key => $prefix) {
            $value = $values[$key] ?? '';
            requireThat(is_string($value) && ($value === '' || preg_match('/^' . $prefix . '[A-Za-z0-9_]+$/D', $value) === 1), 423, 'Solo claves Stripe TEST están permitidas');
        }
        foreach ($values['allowedOrigins'] ?? [] as $origin) {
            requireThat(is_string($origin) && preg_match('~^https://[a-z0-9.-]+(?::[0-9]+)?$~D', $origin) === 1, 503, 'Origen CORS inválido');
        }
    }
    public function value(string $key, mixed $default = null): mixed { return $this->values[$key] ?? $default; }
    public function requirePayments(): void
    {
        requireThat($this->value('paymentsEnabled', false) === true && $this->value('firestoreRulesAudited', false) === true, 423, 'Stripe TEST bloqueado hasta configuración y auditoría');
        requireThat($this->value('stripeSecretKey', '') !== '', 503, 'Falta configuración privada de Stripe TEST');
    }
    public function requireMigration(): void
    {
        requireThat($this->value('migrationEnabled', false) === true && $this->value('firestoreRulesAudited', false) === true, 423, 'Migración bloqueada hasta configuración y auditoría');
        requireThat($this->value('migrationSigningKey', '') !== '', 503, 'Falta configuración privada de migración');
    }
    public function privatePath(string $name): string
    {
        requireThat(preg_match('/^[a-z0-9-]+\.(json|php)$/D', $name) === 1, 500, 'Nombre privado inválido');
        return $this->privateDirectory . '/' . $name;
    }
}
