<?php
/**
 * Gera o PDF do DANFE (NF-e modelo 55) com a biblioteca NFePHP sped-da.
 *
 * Uso: php gerar.php < nota.xml > danfe.pdf
 *   - entrada (stdin): XML da NF-e (<NFe> ou <nfeProc>)
 *   - saída (stdout): PDF
 *   - erro: mensagem em stderr e código de saída 2 (XML recusado) ou 1 (falha interna)
 *
 * O DANFE de NF-e não tem gerador oficial da Receita Federal. A sped-da é a biblioteca
 * de referência da comunidade (projeto NFePHP), em produção há mais de uma década.
 */
declare(strict_types=1);

error_reporting(E_ALL & ~E_DEPRECATED & ~E_USER_DEPRECATED);
ini_set('display_errors', 'stderr');
ini_set('memory_limit', '256M');
date_default_timezone_set('America/Sao_Paulo');

$autoload = __DIR__ . '/vendor/autoload.php';
if (!is_file($autoload)) {
    fwrite(STDERR, "Dependências PHP não instaladas: rode 'composer install' em api/danfe (o replit/construir.sh faz isso).\n");
    exit(1);
}
require $autoload;

use NFePHP\DA\NFe\Danfe;

$xml = stream_get_contents(STDIN);
if ($xml === false || trim($xml) === '') {
    fwrite(STDERR, "XML vazio.\n");
    exit(2);
}

try {
    $xml = completarParaDanfe($xml);
    $danfe = new Danfe($xml);
    $danfe->debugMode(false);
    $danfe->creditsIntegratorFooter('Calculadora RTC - Blend IT | DANFE gerado com NFePHP sped-da');
    $pdf = $danfe->render();
    if (!is_string($pdf) || strncmp($pdf, '%PDF', 4) !== 0) {
        throw new RuntimeException('A sped-da não devolveu um PDF.');
    }
    fwrite(STDOUT, $pdf);
    exit(0);
} catch (InvalidArgumentException $e) {
    fwrite(STDERR, $e->getMessage() . "\n");
    exit(2);
} catch (Throwable $e) {
    $msg = $e->getMessage();
    // A sped-da lança Exception genérica quando o documento não é uma NF-e
    $codigo = stripos($msg, 'não é um') !== false || stripos($msg, 'nao e um') !== false ? 2 : 1;
    fwrite(STDERR, $msg . "\n");
    exit($codigo);
}

/**
 * A sped-da espera alguns grupos que nem toda NF-e tem (ex.: NFC-e sem destinatário,
 * NF-e sem endereço do destinatário). Para não quebrar, completa esses grupos com
 * "Não informado" apenas para a impressão; os valores da nota não são alterados.
 */
function completarParaDanfe(string $xml): string
{
    $dom = new DOMDocument('1.0', 'UTF-8');
    $dom->preserveWhiteSpace = false;
    $anterior = libxml_use_internal_errors(true);
    $ok = $dom->loadXML($xml, LIBXML_NONET);
    libxml_clear_errors();
    libxml_use_internal_errors($anterior);
    if (!$ok) {
        throw new InvalidArgumentException('O arquivo não é um XML válido.');
    }
    $ns = 'http://www.portalfiscal.inf.br/nfe';
    $infNFe = $dom->getElementsByTagName('infNFe')->item(0);
    if (!$infNFe instanceof DOMElement) {
        throw new InvalidArgumentException('O XML não é de NF-e (não tem o grupo infNFe).');
    }
    $mod = $dom->getElementsByTagName('mod')->item(0);
    if ($mod && trim($mod->nodeValue) !== '55') {
        throw new InvalidArgumentException('O DANFE é só para NF-e modelo 55 (este XML é modelo ' . trim($mod->nodeValue) . ').');
    }
    $novo = fn(string $nome, ?string $valor = null) => $valor === null
        ? $dom->createElementNS($ns, $nome)
        : $dom->createElementNS($ns, $nome, htmlspecialchars($valor, ENT_XML1));

    $emit = $infNFe->getElementsByTagName('emit')->item(0);
    $ufEmit = $emit ? ($emit->getElementsByTagName('UF')->item(0)->nodeValue ?? '') : '';
    $dest = $infNFe->getElementsByTagName('dest')->item(0);
    if (!$dest) {
        $dest = $novo('dest');
        $dest->appendChild($novo('xNome', 'DESTINATARIO NAO INFORMADO'));
        $ref = $infNFe->getElementsByTagName('det')->item(0);
        $infNFe->insertBefore($dest, $ref);
    }
    if (!$dest->getElementsByTagName('enderDest')->item(0)) {
        $end = $novo('enderDest');
        foreach (['xLgr' => 'Nao informado', 'nro' => 'S/N', 'xBairro' => 'Nao informado', 'xMun' => 'Nao informado', 'UF' => $ufEmit ?: 'EX'] as $k => $v) {
            $end->appendChild($novo($k, $v));
        }
        $xNome = $dest->getElementsByTagName('xNome')->item(0);
        if ($xNome && $xNome->nextSibling) {
            $dest->insertBefore($end, $xNome->nextSibling);
        } else {
            $dest->appendChild($end);
        }
    }
    if (!$dest->getElementsByTagName('xNome')->item(0)) {
        $dest->insertBefore($novo('xNome', 'DESTINATARIO NAO INFORMADO'), $dest->getElementsByTagName('enderDest')->item(0));
    }
    // Sem grupo de transporte: "9 - sem ocorrência de transporte"
    if (!$infNFe->getElementsByTagName('transp')->item(0)) {
        $transp = $novo('transp');
        $transp->appendChild($novo('modFrete', '9'));
        $total = $infNFe->getElementsByTagName('total')->item(0);
        $infNFe->insertBefore($transp, $total ? $total->nextSibling : null);
    }
    // Item sem grupo de ICMS (XML só com IBS/CBS): a impressão mostra o CST em branco
    foreach ($infNFe->getElementsByTagName('imposto') as $imposto) {
        if (!$imposto->getElementsByTagName('ICMS')->item(0)) {
            $icms = $novo('ICMS');
            $g = $novo('ICMS90');
            $g->appendChild($novo('orig', '0'));
            $g->appendChild($novo('CST', '90'));
            $icms->appendChild($g);
            $imposto->insertBefore($icms, $imposto->firstChild);
        }
    }
    // nfeProc sem protocolo: a sped-da só sabe ler o nfeProc quando há protNFe
    $nfeProc = $dom->getElementsByTagName('nfeProc')->item(0);
    if ($nfeProc && !$dom->getElementsByTagName('protNFe')->item(0)) {
        $nfe = $dom->getElementsByTagName('NFe')->item(0);
        if ($nfe) {
            $doc = new DOMDocument('1.0', 'UTF-8');
            $doc->appendChild($doc->importNode($nfe, true));
            return $doc->saveXML();
        }
    }
    return $dom->saveXML();
}
