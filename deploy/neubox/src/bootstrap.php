<?php
declare(strict_types=1);
namespace Triplogix\Neubox;

foreach (['Support','Config','Http','Firestore','FirebaseIdentity','Pricing','StripeGateway','MigrationService','FinancialService','WebhookService','App'] as $module) {
    require_once __DIR__ . '/' . $module . '.php';
}

function createApp(string $privateDirectory): App
{
    requireThat(!is_link($privateDirectory), 503, 'Directorio privado inválido');
    if (!is_dir($privateDirectory)) {
        $previous = umask(0077);
        try { requireThat(mkdir($privateDirectory, 0700, true), 503, 'No se pudo preparar almacenamiento privado'); }
        finally { umask($previous); }
    }
    requireThat((fileperms($privateDirectory) & 0077) === 0, 503, 'El directorio privado requiere permisos de propietario');
    $path = $privateDirectory . '/config.php'; $values = [];
    if (is_file($path)) {
        requireThat(!is_link($path) && (fileperms($path) & 0077) === 0, 503, 'La configuración privada requiere permisos de propietario');
        $values = require $path;
        requireThat(is_array($values), 503, 'Configuración inválida');
    }
    $config = new Config($values, $privateDirectory); $http = new CurlTransport(); $credentials = new TemporaryGoogleToken($config);
    return new App($config, $http, new Firestore($http, $credentials), new FirebaseIdentity($http, $credentials, $config), new StripeGateway($config, $http));
}
