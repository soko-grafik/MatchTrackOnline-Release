<?php
/**
 * MatchTrack Online - PHP-to-Python CGI Bridge
 * Runs under PHP-FPM as the domain user (no mod_cgi, no chmod +x, no www-data chown needed).
 */

$baseDir = __DIR__;
$scriptPath = $baseDir . DIRECTORY_SEPARATOR . 'matchtrack.py';

if (!is_file($scriptPath)) {
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['detail' => 'matchtrack.py not found']);
    exit;
}

// Prefer backend venv python if already created
$venvPython = $baseDir . '/backend/venv/bin/python';
$pythonBin = is_executable($venvPython) ? $venvPython : 'python3';

// Build CGI environment
$env = $_ENV;
$forwardVars = [
    'REQUEST_METHOD', 'REQUEST_URI', 'QUERY_STRING', 'CONTENT_TYPE', 'CONTENT_LENGTH',
    'SERVER_NAME', 'SERVER_PORT', 'SERVER_PROTOCOL', 'HTTPS', 'REMOTE_ADDR', 'REMOTE_PORT',
    'HTTP_HOST', 'HTTP_USER_AGENT', 'HTTP_ACCEPT', 'HTTP_ACCEPT_LANGUAGE', 'HTTP_ACCEPT_ENCODING',
    'HTTP_COOKIE', 'HTTP_ORIGIN', 'HTTP_REFERER', 'HTTP_X_FORWARDED_FOR', 'HTTP_X_FORWARDED_PROTO',
    'HTTP_X_FORWARDED_HOST', 'HTTP_X_REQUESTED_WITH', 'HTTP_AUTHORIZATION', 'REDIRECT_HTTP_AUTHORIZATION',
    'PATH', 'HOME', 'LANG', 'LC_ALL',
];

foreach ($_SERVER as $key => $val) {
    if (is_string($val) && (strpos($key, 'HTTP_') === 0 || in_array($key, $forwardVars, true))) {
        $env[$key] = $val;
    }
}

// Ensure Authorization header is forwarded even if stripped from $_SERVER
if (empty($env['HTTP_AUTHORIZATION'])) {
    if (!empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
        $env['HTTP_AUTHORIZATION'] = $_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
    } elseif (function_exists('apache_request_headers')) {
        $reqHeaders = apache_request_headers();
        foreach ($reqHeaders as $hk => $hv) {
            if (strtolower($hk) === 'authorization') {
                $env['HTTP_AUTHORIZATION'] = $hv;
                break;
            }
        }
    }
}

$env['GATEWAY_INTERFACE'] = 'CGI/1.1';
$env['MATCHTRACK_RUNTIME'] = 'cgi';
$env['REDIRECT_STATUS'] = '200';
$env['PYTHONIOENCODING'] = 'utf-8';

$descriptors = [
    0 => ['pipe', 'r'],
    1 => ['pipe', 'w'],
    2 => ['pipe', 'w'],
];

$cmd = escapeshellcmd($pythonBin) . ' ' . escapeshellarg($scriptPath);
$proc = proc_open($cmd, $descriptors, $pipes, $baseDir, $env);

if (!is_resource($proc)) {
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['detail' => 'Failed to start Python backend process.']);
    exit;
}

// Stream request body into Python stdin
$inputStream = fopen('php://input', 'rb');
if ($inputStream !== false) {
    stream_copy_to_stream($inputStream, $pipes[0]);
    fclose($inputStream);
}
fclose($pipes[0]);

// Read CGI response (headers + body)
$rawOutput = stream_get_contents($pipes[1]);
$stderrOutput = stream_get_contents($pipes[2]);
fclose($pipes[1]);
fclose($pipes[2]);
$exitCode = proc_close($proc);

if ($rawOutput === false || $rawOutput === '') {
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode([
        'detail' => 'Empty response from Python backend.',
        'exit_code' => $exitCode,
        'stderr' => substr((string)$stderrOutput, -1500),
    ]);
    exit;
}

$sepPos = strpos($rawOutput, "\r\n\r\n");
$sepLen = 4;
if ($sepPos === false) {
    $sepPos = strpos($rawOutput, "\n\n");
    $sepLen = 2;
}

if ($sepPos === false) {
    http_response_code(500);
    header('Content-Type: text/plain; charset=utf-8');
    echo $rawOutput;
    exit;
}

$headerBlock = substr($rawOutput, 0, $sepPos);
$body = substr($rawOutput, $sepPos + $sepLen);

$statusCode = 200;
$headerLines = preg_split("/\r\n|\n/", $headerBlock);
foreach ($headerLines as $line) {
    $line = trim($line);
    if ($line === '' || strpos($line, ':') === false) {
        continue;
    }
    list($name, $value) = explode(':', $line, 2);
    $nameLower = strtolower(trim($name));
    $value = trim($value);
    if ($nameLower === 'status') {
        if (preg_match('/^(\d{3})/', $value, $m)) {
            $statusCode = (int)$m[1];
        }
    } elseif ($nameLower === 'set-cookie') {
        header($name . ': ' . $value, false);
    } else {
        header($name . ': ' . $value, true);
    }
}

http_response_code($statusCode);
echo $body;
