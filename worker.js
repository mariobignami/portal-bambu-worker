// =============================================================================
// Portal Bambu — Cloudflare Worker (módulo ES, sem dependências)
// =============================================================================
// O QUE FAZ
//   Serve portalbambu.com.br a partir da origem GitHub Pages
//   (https://mariobignami.github.io/ e /<repo>/ de cada site), cria as
//   páginas por ferramenta em /<site>/<ferramenta>/ injetando SEO + conteúdo
//   indexável no HTML do app (HTMLRewriter) e redireciona (301) www,
//   subdomínios antigos (<site>.portalbambu.com.br) e caminhos antigos de
//   repo (/bambupdf/ etc.) para as URLs canônicas.
//
// ROTAS (painel da Cloudflare > Worker > Settings > Domains & Routes)
//   portalbambu.com.br/*
//   www.portalbambu.com.br/*
//   *.portalbambu.com.br/*
//
// DADOS DAS FERRAMENTAS (ferramentas.json embutido)
//   O painel da Cloudflare não resolve import de JSON local, então os dados
//   vão embutidos na constante DADOS abaixo (linha "const DADOS = ...;").
//   Este worker.js já está pronto para colar no painel. Quando o
//   ferramentas.json mudar, regenere (na pasta ~/workspace/seo/worker):
//       python3 gerar-worker.py            # escreve worker-final.js
//   O gerador substitui a linha do DADOS pelo JSON atual (aceita também a
//   forma com marcador /*__FERRAMENTAS_JSON__*/ null, usada quando ainda
//   não há dados: nesse caso portal, sites, arquivos da raiz e redirects
//   funcionam, e só /<site>/<ferramenta>/ responde 404).
//
// FORMATO ACEITO DE ferramentas.json (normalizador tolerante a variantes)
//   { "sites": { "pdf": { "nome": "BambuPDF", "ferramentas": [
//       { "id": "merge", "slug": "juntar-pdf", "nome": "Juntar PDF",
//         "conteudo": {
//           "titulo": "...", "descricao": "...", "h1": "...",
//           "abertura": "...", "comoUsar": ["...", "...", "..."],
//           "limitacoes": "..." (ou lista),
//           "faq": [{ "pergunta": "...", "resposta": "..." }],
//           "relacionadas": ["dividir-pdf", ...]  // slugs ou ids do site
//         } } ] } } }
//   Também aceita "sites" como lista, mapa site->ferramentas na raiz,
//   ferramentas como mapa slug->ferramenta e apelidos comuns de campos
//   (title/description/introducao/passos/perguntas/related etc.).
//   Ferramenta sem "conteudo" ganha página mínima gerada dos nomes
//   (title/canonical/__BAMBU_INITIAL_TOOL__/breadcrumb/H1/relacionadas),
//   sem FAQ nem texto inventado.
//
// MÉTODOS
//   GET/HEAD são tratados (HEAD = GET sem corpo). Redirects 301 valem para
//   qualquer método. Outros métodos (POST etc.) numa rota que mapeia para a
//   origem passam direto para a origem correspondente (método, corpo e
//   headers preservados); numa rota sem origem (404) retornam 405.
//
// FALHAS
//   Origem inacessível ou erro HTTP na rota HTML -> 502 amigável.
//   Falha na injeção SEO -> serve o app puro, sem injeção.
//   Sem HTMLRewriter no runtime (ex.: teste local em Node), a injeção cai
//   para substituição de string equivalente.
// =============================================================================

const ORIGEM = "https://mariobignami.github.io";
const DOMINIO = "portalbambu.com.br";

// slug público -> repo no GitHub Pages + nome exibido
const SITES = [
  ["pdf", "bambupdf", "BambuPDF"],
  ["video", "bambu-video", "BambuVídeo"],
  ["audio", "bambu-audio", "BambuÁudio"],
  ["foto", "bambu-foto", "BambuFoto"],
  ["qr", "bambu-qr", "BambuQR"],
  ["curriculo", "bambu-curriculo", "BambuCurrículo"],
  ["calc", "bambu-calc", "BambuCalc"],
  ["dev", "bambu-dev", "BambuDev"],
  ["negocio", "bambu-negocio", "BambuNegócio"],
  ["texto", "bambu-texto", "BambuTexto"],
  ["moeda", "bambu-moeda", "BambuMoeda"],
  ["festa", "bambu-festa", "BambuFesta"],
  ["saude", "bambu-saude", "BambuSaúde"],
  ["meme", "bambu-meme", "BambuMeme"],
  ["estudo", "bambu-estudo", "BambuEstudo"],
  ["casa", "bambu-casa", "BambuCasa"],
  ["receita", "bambu-receita", "BambuReceita"],
  ["fipe", "fipefacil", "FipeFácil"],
].map(([slug, repo, nome]) => ({ slug, repo, nome }));

const SITE_POR_SLUG = new Map(SITES.map((s) => [s.slug, s]));
const SITE_POR_REPO = new Map(SITES.map((s) => [s.repo, s]));
const ARQUIVOS_RAIZ = new Set(["/ads.txt", "/robots.txt", "/sitemap.xml", "/llms.txt"]);
// Arquivos estáticos sob /<site>/... passam para o repo (favicon, manifest,
// service worker, imagens...), para não quebrar assets/downloads do app.
const EXT_ESTATICA = /\.(?:ico|png|jpe?g|gif|webp|svg|avif|css|js|mjs|json|xml|txt|woff2?|ttf|otf|mp3|mp4|webm|pdf|zip|wasm|map)$/i;

// Dados embutidos pelo gerar-worker.py (ver cabeçalho). Não editar à mão.
const DADOS = {"sites":{"pdf":{"nome":"BambuPDF","repo":"bambupdf"},"video":{"nome":"BambuVídeo","repo":"bambu-video"},"audio":{"nome":"BambuÁudio","repo":"bambu-audio"},"foto":{"nome":"BambuFoto","repo":"bambu-foto"},"qr":{"nome":"BambuQR","repo":"bambu-qr"},"curriculo":{"nome":"BambuCurrículo","repo":"bambu-curriculo"},"calc":{"nome":"BambuCalc","repo":"bambu-calc"},"dev":{"nome":"BambuDev","repo":"bambu-dev"},"negocio":{"nome":"BambuNegócio","repo":"bambu-negocio"},"texto":{"nome":"BambuTexto","repo":"bambu-texto"},"moeda":{"nome":"BambuMoeda","repo":"bambu-moeda"},"festa":{"nome":"BambuFesta","repo":"bambu-festa"},"saude":{"nome":"BambuSaúde","repo":"bambu-saude"},"meme":{"nome":"BambuMeme","repo":"bambu-meme"},"estudo":{"nome":"BambuEstudo","repo":"bambu-estudo"},"casa":{"nome":"BambuCasa","repo":"bambu-casa"},"receita":{"nome":"BambuReceita","repo":"bambu-receita"},"fipe":{"nome":"FipeFácil","repo":"fipefacil"}},"ferramentas":[{"site":"pdf","slug":"converter-word-para-pdf","id":"word-pdf","nome":"Word para PDF","conteudo":{"title":"Converter Word para PDF online grátis | BambuPDF","description":"Converta documento Word (.docx) para PDF direto no navegador, sem cadastro e sem enviar o arquivo para servidor. Pré-visualize antes de baixar.","h1":"Converter Word para PDF online grátis","abertura":"Precisa mandar um documento do Word em PDF para ele não desformatar no celular de quem recebe? Arraste o arquivo .docx aqui, confira a pré-visualização e baixe o PDF. A conversão roda inteira no seu navegador: o documento não é enviado para nenhum servidor, o que importa quando o arquivo tem contrato, currículo ou dado pessoal. É grátis, sem cadastro e sem marca d'água, e funciona no computador e no celular, direto na página, sem instalar programa nenhum.","comoUsar":["Arraste o arquivo .docx para a área da ferramenta ou toque em Selecionar arquivo.","Confira a pré-visualização do documento.","Toque em Converter e baixe o PDF gerado."],"limitacoes":"Fontes e efeitos avançados do Word podem sair diferentes no PDF, porque a conversão é feita no navegador, sem o motor do Microsoft Word. Para documento com diagramação complexa, confira o resultado página por página antes de enviar. Arquivos .doc antigos precisam ser salvos como .docx antes.","faq":[{"q":"É grátis mesmo?","a":"Sim. Sem cadastro, sem marca d'água e sem limite de páginas imposto pela ferramenta."},{"q":"Meu documento é enviado para algum servidor?","a":"Não. O arquivo é lido e convertido no seu próprio navegador e nada sai do seu aparelho."},{"q":"Aceita arquivo .doc?","a":"Não diretamente. Abra no Word ou no Google Docs e salve como .docx antes de converter."}],"relacionadas":["converter-pdf-para-word","juntar-pdf","comprimir-pdf","assinar-pdf"]}},{"site":"pdf","slug":"converter-pdf-para-word","id":"pdf-word","nome":"PDF para Word","conteudo":{"title":"Converter PDF para Word online grátis | BambuPDF","description":"Transforme PDF em documento Word (.docx) editável direto no navegador, sem cadastro e sem enviar o arquivo para servidor.","h1":"Converter PDF para Word online grátis","abertura":"Recebeu um PDF e precisa editar o texto? Esta ferramenta extrai o conteúdo do PDF e entrega um arquivo .docx editável no Word, página por página. Tudo acontece no seu navegador, sem upload: o documento não passa por servidor nenhum, então dá para usar com contrato, trabalho de faculdade ou documento pessoal sem expor o arquivo. É grátis e sem cadastro. Funciona melhor com PDF gerado de documento, com texto de verdade selecionável, como os que saem do Word ou de sistemas.","comoUsar":["Arraste o PDF para a área da ferramenta ou toque em Selecionar arquivo.","Confira a pré-visualização das páginas.","Toque em Converter e baixe o .docx editável."],"limitacoes":"O .docx traz o texto editável, mas o desenho exato do PDF não é reproduzido: colunas, tabelas complexas e posicionamento fino podem precisar de ajuste no Word. PDF escaneado, feito só de imagem, não tem texto para extrair e não converte bem; nesse caso seria preciso OCR, que esta ferramenta não faz.","faq":[{"q":"É grátis mesmo?","a":"Sim. Sem cadastro, sem marca d'água e sem limite imposto pela ferramenta."},{"q":"Meu PDF é enviado para algum servidor?","a":"Não. A conversão roda no seu navegador e o arquivo não sai do seu aparelho."},{"q":"PDF escaneado converte?","a":"Não bem. Se o PDF é foto de papel, não há texto selecionável para extrair. Funciona com PDF gerado de documento, com texto de verdade."}],"relacionadas":["converter-word-para-pdf","converter-pdf-para-texto","converter-pdf-para-excel","juntar-pdf"]}},{"site":"pdf","slug":"converter-imagem-para-pdf","id":"img-pdf","nome":"Imagem para PDF","conteudo":{"title":"Converter imagem para PDF online grátis | BambuPDF","description":"Transforme fotos e imagens JPG ou PNG em PDF direto no navegador, sem cadastro e sem enviar os arquivos para servidor.","h1":"Converter imagem para PDF online grátis","abertura":"Precisa enviar foto de documento, comprovante ou trabalho e o sistema só aceita PDF? Selecione as imagens aqui e baixe um PDF com uma imagem por página, na ordem que você escolher. Dá para juntar várias fotos num arquivo só, o que facilita mandar documento frente e verso, recibos ou páginas fotografadas. Tudo roda no seu navegador, sem upload e sem cadastro: as imagens não saem do seu aparelho. É grátis e funciona no celular, onde a maioria dessas fotos já está.","comoUsar":["Selecione uma ou mais imagens JPG ou PNG do aparelho.","Confira a ordem e reordene se precisar.","Toque em Converter e baixe o PDF com as imagens."],"limitacoes":"A qualidade do PDF acompanha a qualidade das imagens originais: foto borrada ou escura continua borrada no PDF. Imagens muito grandes geram PDF pesado; se o destino tiver limite de tamanho, comprima as imagens antes ou use a ferramenta de comprimir PDF depois.","faq":[{"q":"Posso juntar várias imagens num PDF só?","a":"Sim. Selecione todas de uma vez e elas viram páginas do mesmo PDF, na ordem da lista."},{"q":"As imagens são enviadas para algum servidor?","a":"Não. A conversão acontece no seu navegador e nada sai do aparelho."},{"q":"Serve para enviar documento fotografado?","a":"Serve. É o uso mais comum: foto de RG, comprovante ou contrato vira PDF para anexar em cadastro e inscrição."}],"relacionadas":["converter-pdf-para-imagem","juntar-pdf","comprimir-pdf","converter-imagem"]}},{"site":"pdf","slug":"converter-excel-para-pdf","id":"excel-pdf","nome":"Excel / CSV para PDF","conteudo":{"title":"Converter Excel para PDF online grátis | BambuPDF","description":"Converta planilha Excel (.xlsx) ou CSV para PDF direto no navegador, sem cadastro e sem enviar o arquivo para servidor.","h1":"Converter Excel para PDF online grátis","abertura":"Precisa mandar uma planilha em PDF para ninguém alterar os números, ou para imprimir do jeito que está? Selecione o arquivo .xlsx ou .csv aqui, confira a pré-visualização e baixe o PDF. A conversão roda no seu navegador, sem upload: os dados da planilha, que muitas vezes têm valores e informações de clientes, não passam por servidor nenhum. É grátis, sem cadastro e sem marca d'água. Vale para orçamento, relatório, lista de preços e qualquer tabela que precisa sair da planilha e virar documento fechado.","comoUsar":["Selecione o arquivo .xlsx ou .csv do aparelho.","Confira a pré-visualização das tabelas.","Toque em Converter e baixe o PDF gerado."],"limitacoes":"Planilhas muito largas podem quebrar em várias páginas ou ficar com colunas apertadas no PDF, porque a página tem largura fixa. Fórmulas são convertidas pelo valor calculado, e gráficos e formatações muito elaboradas podem sair diferentes do Excel. Confira o resultado antes de enviar.","faq":[{"q":"Aceita arquivo CSV?","a":"Sim. Além do .xlsx, a ferramenta lê .csv e monta a tabela no PDF."},{"q":"Minha planilha é enviada para algum servidor?","a":"Não. Tudo é convertido no seu navegador e o arquivo não sai do aparelho."},{"q":"As fórmulas vão para o PDF?","a":"Vão os valores calculados, que é o que aparece na planilha. O PDF é documento fechado, sem fórmula editável."}],"relacionadas":["converter-pdf-para-excel","converter-word-para-pdf","juntar-pdf","comprimir-pdf"]}},{"site":"pdf","slug":"converter-powerpoint-para-pdf","id":"pptx-pdf","nome":"PowerPoint para PDF","conteudo":{"title":"Converter PowerPoint para PDF online grátis | BambuPDF","description":"Converta apresentação PowerPoint (.pptx) para PDF direto no navegador, sem cadastro e sem enviar o arquivo para servidor.","h1":"Converter PowerPoint para PDF online grátis","abertura":"Vai apresentar ou enviar os slides e quer garantir que abram igual em qualquer aparelho? Converta a apresentação .pptx para PDF aqui e compartilhe um arquivo que todo mundo abre, sem depender de ter o PowerPoint instalado. A ferramenta extrai o conteúdo dos slides e monta o PDF no seu navegador, sem upload e sem cadastro. É grátis e serve para trabalho de faculdade, proposta comercial, aula e reunião. O PDF também é o formato que a maioria dos sistemas de envio e inscrição aceita sem reclamar.","comoUsar":["Selecione o arquivo .pptx da apresentação.","Confira a pré-visualização dos slides.","Toque em Converter e baixe o PDF gerado."],"limitacoes":"A conversão extrai texto e imagens dos slides, mas não reproduz o layout exato da apresentação: posicionamento, animações, transições e efeitos não vão para o PDF. Para apresentação com diagramação caprichada, confira página por página e considere exportar do próprio PowerPoint se o visual for crítico.","faq":[{"q":"As animações vão para o PDF?","a":"Não. PDF é documento parado: vão o texto e as imagens de cada slide, sem animação nem transição."},{"q":"O arquivo é enviado para algum servidor?","a":"Não. A conversão roda no seu navegador e nada sai do seu aparelho."},{"q":"Aceita arquivo .ppt antigo?","a":"Não diretamente. Abra no PowerPoint ou no Google Apresentações e salve como .pptx antes."}],"relacionadas":["converter-word-para-pdf","converter-excel-para-pdf","juntar-pdf","comprimir-pdf"]}},{"site":"pdf","slug":"converter-pdf-para-excel","id":"pdf-excel","nome":"PDF para Excel","conteudo":{"title":"Converter PDF para Excel online grátis | BambuPDF","description":"Extraia tabelas de um PDF para planilha Excel (.xlsx) direto no navegador, sem cadastro e sem enviar o arquivo para servidor.","h1":"Converter PDF para Excel online grátis","abertura":"Recebeu um relatório, extrato ou tabela em PDF e precisa dos números numa planilha para somar, filtrar e conferir? Esta ferramenta lê o texto do PDF e monta um arquivo .xlsx com o conteúdo organizado em linhas e colunas, pronto para abrir no Excel ou no Google Planilhas. Tudo roda no seu navegador, sem upload: documento financeiro e dado de cliente não passam por servidor nenhum. É grátis e sem cadastro. Funciona com PDF que tem texto de verdade, gerado de sistema ou de documento.","comoUsar":["Selecione o PDF com a tabela que você quer extrair.","Confira a pré-visualização do conteúdo lido.","Toque em Converter e baixe a planilha .xlsx."],"limitacoes":"A separação em colunas é estimada a partir da posição do texto no PDF, então tabela complexa, com célula mesclada ou muito espaçamento, pode precisar de ajuste na planilha. PDF escaneado, feito só de imagem, não tem texto para extrair; seria preciso OCR, que esta ferramenta não faz.","faq":[{"q":"Funciona com extrato bancário em PDF?","a":"Funciona se o extrato tiver texto selecionável, como os gerados pelo banco. Confira as colunas depois de abrir a planilha."},{"q":"O PDF é enviado para algum servidor?","a":"Não. A leitura e a conversão acontecem no seu navegador."},{"q":"PDF escaneado converte para Excel?","a":"Não bem. Sem texto selecionável não há o que extrair, e a ferramenta não faz OCR."}],"relacionadas":["converter-excel-para-pdf","converter-pdf-para-word","converter-pdf-para-texto","dividir-pdf"]}},{"site":"pdf","slug":"converter-pdf-para-texto","id":"pdf-text","nome":"PDF para texto","conteudo":{"title":"Converter PDF para texto online grátis | BambuPDF","description":"Extraia o texto de um PDF em arquivo .txt direto no navegador, sem cadastro e sem enviar o documento para servidor.","h1":"Converter PDF para texto online grátis","abertura":"Precisa só do texto de um PDF, sem formatação, para colar em outro lugar, revisar, traduzir ou alimentar outro sistema? Selecione o arquivo aqui e baixe um .txt com o conteúdo extraído página por página. É o caminho mais rápido quando o que importa é o conteúdo, não o visual: contrato, edital, artigo, apostila e relatório viram texto puro em segundos. A extração roda no seu navegador, sem upload e sem cadastro, então o documento não sai do seu aparelho em nenhum momento do processo.","comoUsar":["Selecione o PDF do qual você quer extrair o texto.","Confira a pré-visualização do texto lido.","Toque em Converter e baixe o arquivo .txt."],"limitacoes":"O texto sai puro, sem negrito, tamanho de fonte nem posicionamento: colunas e tabelas podem vir com a ordem das linhas embaralhada. PDF escaneado, feito só de imagem, não tem texto para extrair; seria preciso OCR, que esta ferramenta não faz.","faq":[{"q":"O texto vem com a formatação do PDF?","a":"Não. Sai texto puro, sem fonte nem layout. Se precisa editar mantendo estrutura, use o conversor de PDF para Word."},{"q":"O documento é enviado para algum servidor?","a":"Não. A extração acontece no seu navegador e nada sai do aparelho."},{"q":"Serve para PDF de edital ou apostila?","a":"Serve, desde que o PDF tenha texto selecionável. É um uso comum para buscar e copiar trechos."}],"relacionadas":["converter-pdf-para-word","converter-pdf-para-excel","dividir-pdf","organizar-paginas-pdf"]}},{"site":"pdf","slug":"juntar-pdf","id":"merge","nome":"Juntar PDFs","conteudo":{"title":"Juntar PDF online grátis: unir vários PDFs em um só | BambuPDF","description":"Junte vários arquivos PDF em um só, na ordem que você escolher, direto no navegador. Sem cadastro e sem enviar os arquivos para servidor.","h1":"Juntar PDF online grátis","abertura":"Tem vários PDFs separados e precisa entregar um arquivo só? Adicione todos aqui, coloque na ordem certa e baixe um único PDF com tudo junto. É o uso clássico de juntar documentos para enviar por e-mail, anexar numa inscrição ou mandar para a contabilidade. Os arquivos são unidos no seu navegador, sem upload para servidor, o que importa quando são documentos pessoais ou da empresa. É grátis, sem cadastro e sem marca d'água, e você pode reordenar a lista quantas vezes precisar antes de gerar o arquivo final.","comoUsar":["Adicione dois ou mais PDFs à lista.","Confira a ordem e reordene se precisar.","Toque em Converter e baixe o PDF único."],"limitacoes":"A ordem final é a ordem da lista, então confira antes de converter, principalmente com muitos arquivos. PDFs protegidos por senha precisam ser desbloqueados antes. Arquivos muito grandes dependem da memória do aparelho; no celular, juntar dezenas de PDFs pesados pode ficar lento.","faq":[{"q":"Quantos PDFs posso juntar?","a":"Não há limite imposto pela ferramenta. O limite prático é a memória do seu aparelho."},{"q":"Os arquivos são enviados para algum servidor?","a":"Não. A união acontece no seu navegador e nada sai do seu aparelho."},{"q":"Posso mudar a ordem depois de adicionar?","a":"Sim. Reordene a lista antes de converter e o PDF final segue essa ordem."}],"relacionadas":["dividir-pdf","organizar-paginas-pdf","comprimir-pdf","converter-imagem-para-pdf"]}},{"site":"pdf","slug":"dividir-pdf","id":"split","nome":"Dividir PDF","conteudo":{"title":"Dividir PDF online grátis: separar páginas | BambuPDF","description":"Separe páginas de um PDF em arquivos menores direto no navegador, sem cadastro e sem enviar o documento para servidor.","h1":"Dividir PDF online grátis","abertura":"Precisa mandar só algumas páginas de um PDF grande, ou separar um documento que veio todo junto? Com esta ferramenta você escolhe as páginas e baixa um PDF só com elas, sem precisar imprimir e escanear de novo. Serve para destacar a página de assinatura de um contrato, separar boleto de um carnê, recortar um capítulo de apostila ou reduzir o arquivo antes de anexar num e-mail. Tudo roda no seu navegador, sem upload e sem cadastro: o documento original não sai do seu aparelho.","comoUsar":["Selecione o PDF que você quer dividir.","Escolha as páginas que vão para o novo arquivo.","Toque em Converter e baixe o PDF separado."],"limitacoes":"A ferramenta separa páginas inteiras; ela não recorta um pedaço de dentro da página. PDF protegido por senha precisa ser desbloqueado antes. Se o objetivo é só diminuir o tamanho, comprimir o PDF costuma resolver sem perder páginas.","faq":[{"q":"Posso separar uma página só?","a":"Sim. Escolha só aquela página e baixe um PDF com ela."},{"q":"O arquivo original é alterado?","a":"Não. Você baixa um arquivo novo com as páginas escolhidas e o original fica como estava."},{"q":"O PDF é enviado para algum servidor?","a":"Não. A divisão acontece no seu navegador e nada sai do aparelho."}],"relacionadas":["juntar-pdf","organizar-paginas-pdf","comprimir-pdf","girar-pdf"]}},{"site":"pdf","slug":"organizar-paginas-pdf","id":"organize","nome":"Organizar páginas","conteudo":{"title":"Organizar páginas de PDF online grátis | BambuPDF","description":"Reordene, apague e arrume as páginas de um PDF direto no navegador, sem cadastro e sem enviar o arquivo para servidor.","h1":"Organizar páginas de PDF online grátis","abertura":"Escaneou um documento fora de ordem, ou o PDF veio com página repetida, em branco ou no lugar errado? Aqui você vê as páginas, arrasta para a ordem certa, apaga as que não servem e baixa o PDF arrumado. É o ajuste final antes de enviar contrato, trabalho ou documento para inscrição, quando a ordem das páginas faz diferença. Tudo acontece no seu navegador, sem upload e sem cadastro: o arquivo não passa por servidor nenhum e o original continua intacto no seu aparelho.","comoUsar":["Selecione o PDF que você quer organizar.","Arraste as páginas para a ordem certa e apague as que não servem.","Toque em Converter e baixe o PDF organizado."],"limitacoes":"A ferramenta organiza páginas inteiras; ela não edita o conteúdo dentro da página. PDF protegido por senha precisa ser desbloqueado antes. Em documento com muitas páginas, confira a ordem final com calma antes de baixar, principalmente no celular.","faq":[{"q":"Posso apagar páginas em branco?","a":"Sim. Selecione a página que não serve e remova antes de baixar o PDF final."},{"q":"Dá para juntar páginas de outro PDF?","a":"Para unir arquivos diferentes, use a ferramenta de juntar PDF e depois organize aqui se precisar."},{"q":"O arquivo é enviado para algum servidor?","a":"Não. A organização roda no seu navegador e nada sai do aparelho."}],"relacionadas":["juntar-pdf","dividir-pdf","girar-pdf","numerar-paginas-pdf"]}},{"site":"pdf","slug":"girar-pdf","id":"rotate","nome":"Girar PDF","conteudo":{"title":"Girar PDF online grátis: corrigir página deitada | BambuPDF","description":"Gire as páginas de um PDF que saiu deitado ou de cabeça para baixo, direto no navegador, sem cadastro e sem upload.","h1":"Girar PDF online grátis","abertura":"Escaneou ou fotografou um documento e o PDF saiu deitado, de lado ou de cabeça para baixo? Gire as páginas aqui e baixe o arquivo na posição certa, pronto para enviar sem quem recebe precisar virar a cabeça para ler. Dá para girar o documento inteiro de uma vez, que é o caso mais comum quando a digitalização sai toda virada. A correção roda no seu navegador, sem upload e sem cadastro: o documento não sai do seu aparelho e o arquivo original não é alterado.","comoUsar":["Selecione o PDF com as páginas viradas.","Escolha o giro até as páginas ficarem na posição certa.","Toque em Converter e baixe o PDF corrigido."],"limitacoes":"O giro vale para a página inteira; se só um trecho do conteúdo estiver virado dentro da página, a ferramenta não corrige isso. PDF protegido por senha precisa ser desbloqueado antes. Confira a pré-visualização antes de baixar para não girar para o lado errado.","faq":[{"q":"Posso girar só uma página?","a":"A ferramenta gira as páginas do documento; se só uma estiver virada, confira na pré-visualização como fica o conjunto antes de baixar."},{"q":"A qualidade do PDF muda?","a":"Não. Girar página não recomprime o conteúdo, só muda a orientação."},{"q":"O arquivo é enviado para algum servidor?","a":"Não. Tudo acontece no seu navegador e nada sai do aparelho."}],"relacionadas":["organizar-paginas-pdf","dividir-pdf","juntar-pdf","converter-pdf-para-imagem"]}},{"site":"pdf","slug":"comprimir-pdf","id":"compress-pdf","nome":"Comprimir PDF","conteudo":{"title":"Comprimir PDF online grátis: diminuir o tamanho | BambuPDF","description":"Diminua o tamanho de um PDF para enviar por e-mail ou anexar em sistema, direto no navegador, sem cadastro e sem upload.","h1":"Comprimir PDF online grátis","abertura":"O PDF ficou pesado demais para anexar no e-mail, no WhatsApp ou num sistema com limite de tamanho? Comprima aqui e baixe uma versão mais leve do arquivo, pronta para enviar. É o caso típico de documento escaneado, apresentação com muita imagem e relatório cheio de foto. A compressão roda no seu navegador, sem upload e sem cadastro: o arquivo não passa por servidor nenhum. Você escolhe o nível de compressão conforme a pressa: quanto mais leve, menor a qualidade das imagens dentro do PDF.","comoUsar":["Selecione o PDF pesado que você quer diminuir.","Escolha o nível de compressão e confira o tamanho estimado.","Toque em Converter e baixe o PDF mais leve."],"limitacoes":"Comprimir PDF aqui transforma as páginas em imagem otimizada, então o texto deixa de ser selecionável e pesquisável no arquivo final. Se você precisa manter o texto copiável, guarde o original e envie a versão comprimida só onde o tamanho importa. Compressão forte também reduz a nitidez de imagens e letras pequenas.","faq":[{"q":"O texto continua selecionável depois de comprimir?","a":"Não. As páginas viram imagem otimizada e o texto não pode mais ser selecionado nem buscado no PDF comprimido."},{"q":"Quanto o arquivo diminui?","a":"Depende do conteúdo: PDF com muita imagem diminui bastante; PDF só de texto já é leve e muda pouco."},{"q":"O arquivo é enviado para algum servidor?","a":"Não. A compressão acontece no seu navegador e nada sai do aparelho."}],"relacionadas":["juntar-pdf","dividir-pdf","comprimir-imagem","converter-imagem-para-pdf"]}},{"site":"pdf","slug":"marca-dagua-pdf","id":"watermark","nome":"Marca d'água","conteudo":{"title":"Marca d'água em PDF online grátis | BambuPDF","description":"Adicione marca d'água de texto nas páginas de um PDF direto no navegador, sem cadastro e sem enviar o arquivo para servidor.","h1":"Marca d'água em PDF online grátis","abertura":"Vai enviar um documento e quer deixar claro que é cópia, rascunho ou material confidencial? Adicione uma marca d'água de texto sobre as páginas do PDF, como CONFIDENCIAL, CÓPIA ou o nome da sua empresa, e baixe o arquivo marcado. É um cuidado comum com proposta comercial, contrato em revisão, apostila e documento interno que circula por e-mail. A marca é aplicada no seu navegador, sem upload e sem cadastro: o documento não sai do seu aparelho em nenhum momento do processo.","comoUsar":["Selecione o PDF que vai receber a marca.","Digite o texto da marca e ajuste posição e transparência.","Toque em Converter e baixe o PDF marcado."],"limitacoes":"Marca d'água é aviso visual, não proteção de verdade: ela não impede cópia, impressão nem edição do PDF por quem recebe. Para documento que não pode ser alterado, o caminho é outro, como assinatura digital. Confira se a marca não cobre texto importante das páginas.","faq":[{"q":"A marca d'água protege o PDF contra cópia?","a":"Não. Ela avisa e desestimula o uso indevido, mas não bloqueia cópia nem edição."},{"q":"Posso escrever o nome da minha empresa?","a":"Sim. O texto da marca é livre: nome, aviso ou o que você precisar."},{"q":"O arquivo é enviado para algum servidor?","a":"Não. A marca é aplicada no seu navegador e nada sai do aparelho."}],"relacionadas":["assinar-pdf","numerar-paginas-pdf","juntar-pdf","comprimir-pdf"]}},{"site":"pdf","slug":"numerar-paginas-pdf","id":"pagenumbers","nome":"Numerar páginas","conteudo":{"title":"Numerar páginas de PDF online grátis | BambuPDF","description":"Adicione número de página em todas as folhas de um PDF direto no navegador, sem cadastro e sem enviar o arquivo para servidor.","h1":"Numerar páginas de PDF online grátis","abertura":"Trabalho, relatório ou processo precisa de página numerada e o PDF saiu sem número? Adicione a numeração aqui, escolha a posição na folha e baixe o documento pronto para entregar ou imprimir. Numerar facilita citar página em reunião, conferir se falta folha na impressão e organizar documento longo. A numeração é aplicada no seu navegador, sem upload e sem cadastro: o arquivo não passa por servidor nenhum. Vale para PDF gerado de qualquer programa, inclusive documento escaneado que você juntou aqui mesmo.","comoUsar":["Selecione o PDF que vai ser numerado.","Escolha a posição e o formato do número na página.","Toque em Converter e baixe o PDF numerado."],"limitacoes":"O número é carimbado sobre a página, então confira se ele não cobre rodapé ou texto que já existe no documento. Se o PDF já tiver numeração própria, você terá dois números na folha. PDF protegido por senha precisa ser desbloqueado antes.","faq":[{"q":"Posso começar a numeração de outro número?","a":"Confira as opções da ferramenta ao numerar; o padrão é começar da primeira página."},{"q":"Serve para documento escaneado?","a":"Sim. O número é aplicado sobre a página, seja ela texto ou imagem escaneada."},{"q":"O arquivo é enviado para algum servidor?","a":"Não. A numeração acontece no seu navegador e nada sai do aparelho."}],"relacionadas":["organizar-paginas-pdf","marca-dagua-pdf","juntar-pdf","assinar-pdf"]}},{"site":"pdf","slug":"assinar-pdf","id":"sign","nome":"Assinar PDF","conteudo":{"title":"Assinar PDF online grátis: desenhar assinatura | BambuPDF","description":"Assine um PDF desenhando sua assinatura na tela, direto no navegador, sem cadastro e sem enviar o documento para servidor.","h1":"Assinar PDF online grátis","abertura":"Recebeu um contrato, termo ou autorização em PDF e precisa assinar sem imprimir, assinar no papel e escanear de volta? Desenhe sua assinatura com o dedo ou o mouse, posicione sobre a linha do documento e baixe o PDF assinado, pronto para devolver por e-mail ou WhatsApp. Tudo roda no seu navegador, sem upload e sem cadastro: documento com sua assinatura não passa por servidor nenhum. É grátis e funciona especialmente bem no celular, onde desenhar com o dedo é mais natural.","comoUsar":["Selecione o PDF que você vai assinar.","Desenhe sua assinatura e posicione sobre a linha do documento.","Toque em Converter e baixe o PDF assinado."],"limitacoes":"Esta é uma assinatura desenhada, como assinar no papel e escanear: ela não é assinatura digital com certificado (ICP-Brasil) e não tem a mesma validade jurídica reforçada. Se o documento exigir certificado digital, use a ferramenta oficial indicada por quem pediu. Confira o posicionamento antes de baixar.","faq":[{"q":"Essa assinatura tem validade jurídica?","a":"Ela equivale a assinar no papel e digitalizar. Para exigência de certificado digital ICP-Brasil, é preciso a ferramenta oficial do certificado."},{"q":"Posso assinar pelo celular?","a":"Sim. Desenhar com o dedo na tela do celular costuma ser o jeito mais fácil."},{"q":"O documento é enviado para algum servidor?","a":"Não. A assinatura é aplicada no seu navegador e nada sai do aparelho."}],"relacionadas":["marca-dagua-pdf","juntar-pdf","converter-word-para-pdf","numerar-paginas-pdf"]}},{"site":"pdf","slug":"converter-pdf-para-imagem","id":"pdf-img","nome":"PDF para imagem","conteudo":{"title":"Converter PDF para imagem online grátis (JPG/PNG) | BambuPDF","description":"Transforme cada página de um PDF em imagem JPG ou PNG direto no navegador, sem cadastro e sem enviar o arquivo para servidor.","h1":"Converter PDF para imagem online grátis","abertura":"Precisa de uma página do PDF como imagem para postar, mandar no WhatsApp ou colar numa apresentação? Converta aqui e baixe cada página como JPG ou PNG, sem precisar tirar print da tela e recortar. É o caminho para transformar cartaz, certificado, página de apostila ou comprovante em imagem compartilhável. A conversão roda no seu navegador, sem upload e sem cadastro: o documento não sai do seu aparelho. Você escolhe o formato conforme o uso: JPG para foto e PNG para imagem com texto nítido.","comoUsar":["Selecione o PDF que você quer virar imagem.","Escolha o formato JPG ou PNG e a qualidade.","Toque em Converter e baixe as imagens das páginas."],"limitacoes":"Imagem não tem texto selecionável: o que era texto no PDF vira desenho na foto. Qualidade maior gera arquivo mais pesado, e PDF com muitas páginas gera muitas imagens. Para mandar o documento inteiro para alguém ler, o PDF original continua sendo o melhor formato.","faq":[{"q":"Qual formato escolher, JPG ou PNG?","a":"JPG gera arquivo menor e serve para foto. PNG mantém texto e linhas mais nítidos, com arquivo maior."},{"q":"Posso converter uma página só?","a":"Sim. Separe a página antes com a ferramenta de dividir PDF ou baixe só a imagem dela."},{"q":"O arquivo é enviado para algum servidor?","a":"Não. A conversão acontece no seu navegador e nada sai do aparelho."}],"relacionadas":["converter-imagem-para-pdf","converter-imagem","comprimir-imagem","dividir-pdf"]}},{"site":"pdf","slug":"converter-imagem","id":"img-format","nome":"Converter imagem","conteudo":{"title":"Converter imagem online grátis: JPG, PNG e WebP | BambuPDF","description":"Converta imagem entre JPG, PNG e WebP direto no navegador, sem cadastro, sem marca d'água e sem enviar o arquivo para servidor.","h1":"Converter imagem online grátis","abertura":"O sistema pede JPG e sua imagem está em PNG, ou o site só aceita WebP e você tem um JPG? Converta o formato aqui em segundos e baixe a imagem pronta para enviar. Também serve para transformar PNG pesado em JPG leve para e-mail e WhatsApp, ou gerar WebP para deixar um site mais rápido. A conversão roda no seu navegador, sem upload e sem cadastro: suas fotos não passam por servidor nenhum. É grátis, sem marca d'água e funciona no celular e no computador.","comoUsar":["Selecione a imagem que você quer converter.","Escolha o formato de destino: JPG, PNG ou WebP.","Toque em Converter e baixe a imagem convertida."],"limitacoes":"Converter para JPG remove a transparência de PNG: o fundo transparente vira fundo sólido. Converter JPG para PNG não recupera qualidade já perdida; o arquivo só muda de formato e costuma ficar maior. Para diminuir tamanho de verdade, use a ferramenta de comprimir imagem.","faq":[{"q":"PNG com fundo transparente vira JPG?","a":"Vira, mas a transparência se perde e o fundo fica sólido. Se precisa do fundo transparente, mantenha em PNG ou WebP."},{"q":"A qualidade muda na conversão?","a":"Depende do formato: JPG comprime e pode perder detalhe; PNG preserva. Confira o resultado antes de apagar o original."},{"q":"A imagem é enviada para algum servidor?","a":"Não. A conversão roda no seu navegador e nada sai do aparelho."}],"relacionadas":["comprimir-imagem","converter-imagem-para-pdf","converter-pdf-para-imagem","juntar-pdf"]}},{"site":"pdf","slug":"comprimir-imagem","id":"img-compress","nome":"Comprimir / redimensionar imagem","conteudo":{"title":"Comprimir imagem online grátis: diminuir foto | BambuPDF","description":"Diminua o tamanho de fotos JPG, PNG e WebP e redimensione direto no navegador, sem cadastro e sem enviar a imagem para servidor.","h1":"Comprimir imagem online grátis","abertura":"A foto ficou pesada demais para anexar, enviar ou subir num site com limite de tamanho? Comprima aqui, ajuste a qualidade e as dimensões, e baixe uma versão leve da imagem, pronta para usar. É o caso típico de foto de celular enviada para cadastro, anúncio, currículo e sistema que rejeita arquivo grande. A compressão roda no seu navegador, sem upload e sem cadastro: suas fotos não passam por servidor nenhum. Você controla o equilíbrio entre tamanho e qualidade e confere o resultado antes de baixar.","comoUsar":["Selecione a imagem pesada que você quer diminuir.","Ajuste qualidade e dimensões e confira o tamanho estimado.","Toque em Converter e baixe a imagem comprimida."],"limitacoes":"Comprimir demais deixa a foto borrada e com defeitos visíveis, principalmente em texto pequeno e documento fotografado. Guarde sempre a foto original: compressão com perda de qualidade não tem volta. Se a imagem já estiver otimizada, a ferramenta avisa e mantém o arquivo como está.","faq":[{"q":"Comprimir estraga a foto?","a":"Comprimir pouco, quase não se percebe. Comprimir muito borra detalhes. Por isso você ajusta a qualidade e confere antes de baixar."},{"q":"Posso só redimensionar sem comprimir?","a":"Sim. Dá para mudar as dimensões da imagem mantendo o formato."},{"q":"A imagem é enviada para algum servidor?","a":"Não. Tudo acontece no seu navegador e nada sai do aparelho."}],"relacionadas":["converter-imagem","converter-imagem-para-pdf","comprimir-pdf","converter-pdf-para-imagem"]}},{"site":"video","slug":"comprimir-video","id":"compress","nome":"Comprimir vídeo","conteudo":null},{"site":"video","slug":"converter-video","id":"convert","nome":"Converter vídeo","conteudo":null},{"site":"video","slug":"cortar-video","id":"trim","nome":"Cortar vídeo","conteudo":null},{"site":"video","slug":"extrair-audio-de-video","id":"audio","nome":"Extrair áudio","conteudo":null},{"site":"video","slug":"remover-audio-de-video","id":"mute","nome":"Remover/trocar áudio","conteudo":null},{"site":"video","slug":"fazer-gif-de-video","id":"gif","nome":"GIF/WebP de vídeo","conteudo":null},{"site":"video","slug":"extrair-frames-de-video","id":"frames","nome":"Frames/capa","conteudo":null},{"site":"video","slug":"redimensionar-video","id":"resize","nome":"Redimensionar/formatos sociais","conteudo":null},{"site":"video","slug":"girar-video","id":"transform","nome":"Girar/espelhar/velocidade/volume","conteudo":null},{"site":"video","slug":"juntar-videos","id":"join","nome":"Juntar vídeos","conteudo":null},{"site":"video","slug":"informacoes-do-video","id":"info","nome":"Informações do vídeo","conteudo":null},{"site":"audio","slug":"converter-audio","id":"convert","nome":"Converter áudio","conteudo":null},{"site":"audio","slug":"cortar-audio","id":"cut","nome":"Cortar áudio","conteudo":null},{"site":"audio","slug":"juntar-audios","id":"join","nome":"Juntar áudios","conteudo":null},{"site":"audio","slug":"alterar-velocidade-do-audio","id":"speed","nome":"Velocidade/tom","conteudo":null},{"site":"audio","slug":"aumentar-volume-do-audio","id":"volume","nome":"Volume/normalizar","conteudo":null},{"site":"audio","slug":"remover-silencio-do-audio","id":"silence","nome":"Remover silêncio","conteudo":null},{"site":"audio","slug":"gravar-audio","id":"record","nome":"Gravar pelo microfone","conteudo":null},{"site":"audio","slug":"extrair-audio-de-video","id":"extract","nome":"Extrair MP3 de vídeo","conteudo":null},{"site":"audio","slug":"informacoes-do-audio","id":"info","nome":"Informações do arquivo","conteudo":null},{"site":"foto","slug":"remover-fundo-de-foto","id":"bg","nome":"Remover fundo (IA)","conteudo":{"title":"Remover fundo de foto online grátis com IA | BambuFoto","description":"Remova o fundo de uma foto com inteligência artificial direto no navegador, grátis, sem cadastro e sem enviar a imagem para servidor.","h1":"Remover fundo de foto online grátis","abertura":"Precisa da foto só com a pessoa ou o produto, sem o fundo atrás? Selecione a imagem aqui e a inteligência artificial recorta o assunto principal e entrega a foto com fundo transparente, pronta para montar arte, anúncio, currículo ou figurinha. O processamento roda no seu navegador, sem upload: sua foto não passa por servidor nenhum, diferente dos sites que pedem cadastro e cobram pela imagem em alta resolução. É grátis, sem marca d'água e em resolução cheia. Funciona melhor com assunto bem definido e contraste com o fundo.","comoUsar":["Selecione a foto da qual você quer remover o fundo.","Aguarde a inteligência artificial recortar o assunto principal.","Baixe a imagem com fundo transparente em PNG."],"limitacoes":"O recorte é feito por modelo de IA no navegador: cabelo fino, vidro, objeto transparente e fundo muito parecido com o assunto podem sair com falhas nas bordas. Foto pequena gera resultado pequeno; para uso grande, parta da foto na maior resolução que tiver. A primeira utilização pode demorar um pouco enquanto o modelo carrega.","faq":[{"q":"É grátis em alta resolução?","a":"Sim. Sem cadastro, sem marca d'água e sem reduzir a foto para liberar o download."},{"q":"Minha foto é enviada para algum servidor?","a":"Não. A IA roda no seu navegador e a imagem não sai do aparelho."},{"q":"Funciona com foto de produto para anúncio?","a":"Funciona. É um dos usos mais comuns: produto recortado para montar arte de venda e catálogo."}],"relacionadas":["comprimir-imagem","redimensionar-imagem","recortar-imagem","foto-3x4"]}},{"site":"foto","slug":"comprimir-imagem","id":"compress","nome":"Comprimir imagem","conteudo":null},{"site":"foto","slug":"redimensionar-imagem","id":"resize","nome":"Redimensionar","conteudo":null},{"site":"foto","slug":"recortar-imagem","id":"crop","nome":"Recortar","conteudo":null},{"site":"foto","slug":"converter-imagem","id":"convert","nome":"Converter formato","conteudo":null},{"site":"foto","slug":"foto-3x4","id":"doc","nome":"Foto 3x4 / documento","conteudo":null},{"site":"foto","slug":"marca-dagua-em-foto","id":"watermark","nome":"Marca d'água","conteudo":null},{"site":"foto","slug":"ajustar-foto","id":"adjust","nome":"Ajustes","conteudo":null},{"site":"foto","slug":"girar-imagem","id":"rotate","nome":"Girar/espelhar","conteudo":null},{"site":"qr","slug":"gerar-qr-code","id":"link","nome":"QR de link","conteudo":null},{"site":"qr","slug":"qr-code-pix","id":"pix","nome":"QR Pix","conteudo":{"title":"Gerador de QR Code Pix grátis: receber pagamentos | BambuQR","description":"Gere o QR Code Pix da sua chave para receber pagamentos, com valor e descrição opcionais. Grátis, sem cadastro e no navegador.","h1":"Gerador de QR Code Pix grátis","abertura":"Quer receber Pix sem ficar ditando chave para cada cliente? Gere aqui o QR Code da sua chave Pix, com valor fixo ou aberto e descrição opcional, e baixe a imagem para imprimir, colar no balcão ou mandar no WhatsApp. Quem paga só aponta a câmera do aplicativo do banco e confirma. O código é gerado no seu navegador, no padrão BR Code do Banco Central, sem cadastro e sem enviar sua chave para servidor nenhum. É grátis e serve para comércio, autônomo, feirante e qualquer pessoa que recebe Pix com frequência.","comoUsar":["Informe sua chave Pix e o nome de quem recebe.","Defina o valor, se quiser fixo, e uma descrição opcional.","Gere o QR Code e baixe a imagem para imprimir ou compartilhar."],"limitacoes":"Este é um QR Code Pix estático, gerado a partir da sua chave: ele não confirma pagamento sozinho nem substitui o QR dinâmico que bancos e maquininhas geram por cobrança. Confira sempre no aplicativo do seu banco se o valor caiu antes de entregar produto ou serviço. Revise a chave digitada: QR com chave errada manda o dinheiro para outra pessoa.","faq":[{"q":"Preciso ter conta em algum serviço para gerar?","a":"Não. Basta sua chave Pix. O código é gerado no navegador, sem cadastro."},{"q":"Posso gerar com valor fixo?","a":"Sim. Você pode fixar o valor ou deixar aberto para quem paga digitar."},{"q":"O QR Code confirma que recebi?","a":"Não. Ele só facilita o pagamento. A confirmação é sempre no aplicativo do seu banco."}],"relacionadas":["gerar-qr-code","plaquinha-pix","ler-qr-code","decodificar-pix"]}},{"site":"qr","slug":"qr-code-wifi","id":"wifi","nome":"QR Wi-Fi","conteudo":null},{"site":"qr","slug":"qr-code-whatsapp","id":"whats","nome":"QR WhatsApp","conteudo":null},{"site":"qr","slug":"qr-code-cartao-de-visita","id":"vcard","nome":"QR cartão de visita","conteudo":null},{"site":"qr","slug":"qr-code-email","id":"email","nome":"QR e-mail","conteudo":null},{"site":"qr","slug":"qr-code-telefone","id":"phone","nome":"QR telefone/SMS","conteudo":null},{"site":"qr","slug":"qr-code-localizacao","id":"geo","nome":"QR localização","conteudo":null},{"site":"qr","slug":"qr-code-evento","id":"event","nome":"QR evento/calendário","conteudo":null},{"site":"qr","slug":"qr-code-redes-sociais","id":"social","nome":"QR redes sociais","conteudo":null},{"site":"qr","slug":"ler-qr-code","id":"read","nome":"Ler QR Code","conteudo":null},{"site":"qr","slug":"qr-code-em-lote","id":"batch","nome":"QR em lote","conteudo":null},{"site":"qr","slug":"plaquinha-pix","id":"cards","nome":"Plaquinhas para mesa","conteudo":null},{"site":"qr","slug":"decodificar-pix","id":"pix-decoder","nome":"Decodificar/validar Pix","conteudo":null},{"site":"curriculo","slug":"criar-curriculo-online","id":"editor","nome":"Editor de currículo","conteudo":{"title":"Criar currículo online grátis em PDF | BambuCurrículo","description":"Monte um currículo profissional e baixe em PDF, DOCX, TXT ou JSON, grátis e sem cadastro, com nota ATS explicada.","h1":"Criar currículo online grátis","abertura":"Precisa de um currículo pronto para enviar hoje, sem pagar site que cobra justamente na hora de baixar? Monte o seu aqui preenchendo experiência, formação e habilidades, veja a pré-visualização em tempo real e baixe grátis em PDF, DOCX, TXT ou JSON. O modelo é pensado para passar nos sistemas de triagem das empresas, os ATS, e a ferramenta mostra uma nota explicada do currículo para você corrigir o que está fraco. Tudo roda no seu navegador, sem cadastro: seus dados pessoais não são enviados para servidor nenhum.","comoUsar":["Preencha seus dados, experiências, formação e habilidades.","Confira a pré-visualização e a nota ATS explicada.","Baixe o currículo grátis em PDF, DOCX, TXT ou JSON."],"limitacoes":"A nota ATS é uma orientação baseada em boas práticas de triagem automática; cada empresa usa critérios próprios e nenhum currículo tem aprovação garantida. Revise ortografia, datas e contatos antes de enviar, porque erro de digitação em telefone e e-mail custa entrevista. Adapte o currículo para cada vaga usando as palavras da descrição.","faq":[{"q":"O download é grátis mesmo?","a":"Sim. PDF, DOCX, TXT e JSON sem pagar e sem cadastro. A exportação não é bloqueada atrás de plano pago."},{"q":"O que é a nota ATS?","a":"É uma avaliação explicada de como sistemas automáticos de triagem tendem a ler seu currículo, com o que melhorar."},{"q":"Meus dados são enviados para algum servidor?","a":"Não. O currículo é montado no seu navegador e nada sai do aparelho."}],"relacionadas":["importar-curriculo","analisar-curriculo-ats","curriculo-para-vaga","carta-de-apresentacao"]}},{"site":"curriculo","slug":"importar-curriculo","id":"import","nome":"Importar currículo","conteudo":null},{"site":"curriculo","slug":"analisar-curriculo-ats","id":"ats","nome":"Nota ATS explicada","conteudo":null},{"site":"curriculo","slug":"curriculo-para-vaga","id":"match","nome":"Currículo x vaga","conteudo":null},{"site":"curriculo","slug":"carta-de-apresentacao","id":"letter","nome":"Carta de apresentação","conteudo":null},{"site":"calc","slug":"salario-liquido","id":"salario","nome":"Salário líquido CLT","conteudo":{"title":"Calculadora de salário líquido CLT 2026 | BambuCalc","description":"Calcule quanto cai na conta: salário bruto menos INSS e Imposto de Renda pelas tabelas oficiais de 2026. Grátis e sem cadastro.","h1":"Calculadora de salário líquido CLT","abertura":"Recebeu proposta de emprego ou quer conferir o holerite e saber quanto realmente cai na conta? Informe o salário bruto e a calculadora desconta INSS e Imposto de Renda usando as tabelas oficiais de 2026, mostrando cada desconto separado para você entender a conta. Também dá para considerar dependentes e outros descontos comuns. Tudo roda no seu navegador, grátis e sem cadastro: seu salário não é enviado para servidor nenhum. É a conta que importa na hora de comparar proposta, negociar aumento ou planejar o orçamento do mês com o valor líquido real.","comoUsar":["Informe o salário bruto mensal.","Adicione dependentes e outros descontos, se tiver.","Veja o salário líquido e o detalhe de cada desconto."],"limitacoes":"O cálculo usa as tabelas oficiais de INSS e Imposto de Renda de 2026 e considera os descontos informados. Benefícios, vale-transporte, plano de saúde, pensão e acordos específicos de cada empresa podem mudar o líquido final. O resultado é uma estimativa para conferência; o valor oficial é o do seu holerite.","faq":[{"q":"As tabelas são as de 2026?","a":"Sim. INSS e Imposto de Renda seguem as tabelas oficiais vigentes em 2026."},{"q":"A calculadora considera dependentes?","a":"Sim. Você informa o número de dependentes e a dedução entra na conta do Imposto de Renda."},{"q":"Meus dados são enviados para algum servidor?","a":"Não. O cálculo roda no seu navegador e nada sai do aparelho."}],"relacionadas":["calculadora-de-rescisao","calculadora-de-ferias","decimo-terceiro","clt-ou-pj"]}},{"site":"calc","slug":"calculadora-de-rescisao","id":"rescisao","nome":"Rescisão","conteudo":null},{"site":"calc","slug":"calculadora-de-ferias","id":"ferias","nome":"Férias + 1/3","conteudo":null},{"site":"calc","slug":"decimo-terceiro","id":"decimo","nome":"13º salário","conteudo":null},{"site":"calc","slug":"horas-extras","id":"horas","nome":"Horas extras","conteudo":null},{"site":"calc","slug":"seguro-desemprego","id":"seguro","nome":"Seguro-desemprego","conteudo":null},{"site":"calc","slug":"calculadora-de-plr","id":"plr","nome":"PLR líquida","conteudo":null},{"site":"calc","slug":"clt-ou-pj","id":"cltpj","nome":"CLT x PJ","conteudo":null},{"site":"calc","slug":"juros-compostos","id":"juros","nome":"Juros compostos","conteudo":null},{"site":"calc","slug":"financiamento-price-sac","id":"financ","nome":"Financiamento Price x SAC","conteudo":null},{"site":"calc","slug":"etanol-ou-gasolina","id":"combustivel","nome":"Etanol x gasolina","conteudo":null},{"site":"calc","slug":"calculadora-de-desconto","id":"desconto","nome":"Desconto","conteudo":null},{"site":"calc","slug":"porcentagem","id":"porcentagem","nome":"Porcentagem/regra de três","conteudo":null},{"site":"dev","slug":"formatador-json","id":"json","nome":"JSON","conteudo":null},{"site":"dev","slug":"json-para-yaml","id":"yaml","nome":"JSON ⇄ YAML","conteudo":null},{"site":"dev","slug":"decodificar-jwt","id":"jwt","nome":"JWT decoder","conteudo":null},{"site":"dev","slug":"testar-regex","id":"regex","nome":"Regex","conteudo":null},{"site":"dev","slug":"contador-de-caracteres","id":"counter","nome":"Contador","conteudo":null},{"site":"dev","slug":"calculadora-de-sub-rede","id":"subnet","nome":"Sub-rede","conteudo":null},{"site":"dev","slug":"explicador-cron","id":"cron","nome":"Cron","conteudo":null},{"site":"dev","slug":"conversor-timestamp","id":"timestamp","nome":"Timestamp","conteudo":null},{"site":"dev","slug":"base64","id":"base64","nome":"Base64","conteudo":null},{"site":"dev","slug":"url-encode","id":"url","nome":"URL encode/decode","conteudo":null},{"site":"dev","slug":"gerador-de-hash","id":"hash","nome":"SHA/hash","conteudo":null},{"site":"dev","slug":"converter-bases-numericas","id":"baseconv","nome":"Bases numéricas","conteudo":null},{"site":"dev","slug":"gerador-de-uuid","id":"uuid","nome":"UUID","conteudo":null},{"site":"dev","slug":"gerador-de-senha","id":"password","nome":"Senha","conteudo":null},{"site":"dev","slug":"conversor-de-cores","id":"color","nome":"Cores","conteudo":null},{"site":"dev","slug":"calculadora-chmod","id":"chmod","nome":"chmod","conteudo":null},{"site":"dev","slug":"codigos-http","id":"http","nome":"Códigos HTTP","conteudo":null},{"site":"dev","slug":"comparar-textos-diff","id":"diff","nome":"Diff","conteudo":null},{"site":"dev","slug":"converter-caixa-de-texto","id":"case","nome":"Case converter","conteudo":null},{"site":"dev","slug":"json-para-csv","id":"jsoncsv","nome":"JSON ⇄ CSV","conteudo":null},{"site":"dev","slug":"gerador-de-token","id":"token","nome":"Token","conteudo":null},{"site":"negocio","slug":"gerador-de-orcamento","id":"quote","nome":"Orçamento","conteudo":null},{"site":"negocio","slug":"gerador-de-recibo","id":"receipt","nome":"Recibo","conteudo":null},{"site":"negocio","slug":"ordem-de-servico","id":"service","nome":"Ordem de serviço","conteudo":null},{"site":"negocio","slug":"etiqueta-de-envio","id":"label","nome":"Etiqueta de envio","conteudo":null},{"site":"negocio","slug":"cardapio-digital","id":"menu","nome":"Cardápio/catálogo","conteudo":null},{"site":"negocio","slug":"calculadora-de-preco","id":"pricing","nome":"Precificação","conteudo":null},{"site":"negocio","slug":"fechamento-de-caixa","id":"cash","nome":"Troco/fechamento de caixa","conteudo":null},{"site":"negocio","slug":"controle-de-fiado","id":"credit","nome":"Controle de fiado","conteudo":null},{"site":"negocio","slug":"link-whatsapp","id":"whats","nome":"Link/modelos WhatsApp","conteudo":null},{"site":"negocio","slug":"plaquinha-pix","id":"pix","nome":"Plaquinha Pix/cartão","conteudo":null},{"site":"negocio","slug":"ponto-de-equilibrio","id":"calc","nome":"Ponto de equilíbrio/markup","conteudo":null},{"site":"texto","slug":"contador-de-palavras","id":"counter","nome":"Contador completo","conteudo":{"title":"Contador de palavras e caracteres online grátis | BambuTexto","description":"Conte palavras, caracteres, frases e tempo de leitura de qualquer texto direto no navegador, grátis e sem cadastro.","h1":"Contador de palavras online grátis","abertura":"Precisa saber quantas palavras tem seu texto para respeitar limite de redação, trabalho, post ou descrição? Cole o texto aqui e veja na hora palavras, caracteres com e sem espaços, frases, parágrafos e o tempo estimado de leitura. É a ferramenta de quem escreve para prova, faculdade, blog, rede social ou trabalho e precisa conferir tamanho sem abrir editor pesado. Tudo roda no seu navegador: o texto colado não é enviado para servidor nenhum, então dá para contar documento de trabalho e texto pessoal sem preocupação. Grátis e sem cadastro.","comoUsar":["Cole ou digite o texto na área da ferramenta.","Veja as contagens atualizadas enquanto você escreve ou edita.","Ajuste o texto até chegar ao tamanho que você precisa."],"limitacoes":"O tempo de leitura é uma estimativa pela velocidade média de leitura; cada pessoa lê num ritmo. A contagem segue as palavras separadas por espaço, então número, hífen e pontuação podem contar de um jeito diferente do critério de uma prova ou plataforma específica. Na dúvida, confira a regra de quem vai receber o texto.","faq":[{"q":"Conta caracteres com e sem espaços?","a":"Sim. A ferramenta mostra as duas contagens, porque cada limite usa um critério."},{"q":"Meu texto é enviado para algum servidor?","a":"Não. A contagem acontece no seu navegador e o texto não sai do aparelho."},{"q":"Serve para conferir limite de rede social?","a":"Serve. E para os limites de cada rede, há a ferramenta de limites de redes sociais aqui no BambuTexto."}],"relacionadas":["limites-de-redes-sociais","converter-caixa-de-texto","limpar-texto","comparar-textos"]}},{"site":"texto","slug":"limites-de-redes-sociais","id":"social","nome":"Limites de redes sociais","conteudo":null},{"site":"texto","slug":"converter-caixa-de-texto","id":"case","nome":"Converter caixa","conteudo":null},{"site":"texto","slug":"limpar-texto","id":"clean","nome":"Limpar texto","conteudo":null},{"site":"texto","slug":"organizar-linhas-de-texto","id":"lines","nome":"Ferramentas de linhas","conteudo":null},{"site":"texto","slug":"comparar-textos","id":"compare","nome":"Comparar textos","conteudo":null},{"site":"texto","slug":"substituir-texto","id":"replace","nome":"Substituir em massa","conteudo":null},{"site":"texto","slug":"geradores-de-texto","id":"generators","nome":"Geradores","conteudo":null},{"site":"moeda","slug":"conversor-de-moedas","id":"converter","nome":"Conversor de moedas/cripto","conteudo":{"title":"Conversor de moedas online: dólar, euro e cripto | BambuMoeda","description":"Converta dólar, euro, real e criptomoedas com cotações ao vivo de referência, grátis e sem cadastro, direto no navegador.","h1":"Conversor de moedas online grátis","abertura":"Precisa saber quanto vale um preço em dólar, quanto vai custar aquela compra no exterior ou quanto seu saldo em cripto representa em reais? Escolha as moedas, digite o valor e veja a conversão com cotações ao vivo de referência, incluindo dólar, euro, real e criptomoedas como bitcoin e solana. É a consulta rápida antes de comprar, viajar, precificar produto importado ou conferir um pagamento recebido de fora. Grátis e sem cadastro, direto no navegador, sem precisar abrir aplicativo de banco ou casa de câmbio para uma conta simples.","comoUsar":["Escolha a moeda de origem e a de destino.","Digite o valor que você quer converter.","Veja o resultado com a cotação ao vivo de referência."],"limitacoes":"As cotações são de referência, atualizadas ao vivo, mas o valor final de uma compra ou câmbio real inclui spread, taxas e IOF do banco ou da casa de câmbio, então pode diferir do convertido aqui. Conversão de criptomoeda também varia a cada instante. Isto não é recomendação de investimento; é só uma ferramenta de consulta e cálculo.","faq":[{"q":"A cotação é a mesma do banco?","a":"Não exatamente. Aqui é a cotação de referência do mercado; banco e casa de câmbio aplicam spread e taxas sobre ela."},{"q":"Converte criptomoeda também?","a":"Sim. Além de moedas como dólar e euro, converte criptomoedas como bitcoin e solana."},{"q":"Preciso me cadastrar para usar?","a":"Não. É grátis, sem cadastro, e a conversão é feita na página."}],"relacionadas":["cotacao-do-dolar","cotacao-do-euro","preco-do-bitcoin","historico-de-cotacao"]}},{"site":"moeda","slug":"cotacao-do-dolar","id":"usd","nome":"Cotação do dólar","conteudo":null},{"site":"moeda","slug":"cotacao-do-euro","id":"eur","nome":"Cotação do euro","conteudo":null},{"site":"moeda","slug":"preco-do-bitcoin","id":"btc","nome":"Preço do bitcoin","conteudo":null},{"site":"moeda","slug":"preco-da-solana","id":"sol","nome":"Preço da solana","conteudo":null},{"site":"moeda","slug":"historico-de-cotacao","id":"history","nome":"Histórico/gráfico","conteudo":null},{"site":"moeda","slug":"compra-internacional-cartao","id":"card","nome":"Compra no cartão (spread/IOF)","conteudo":null},{"site":"moeda","slug":"meta-de-preco","id":"target","nome":"Meta de preço","conteudo":null},{"site":"festa","slug":"calculadora-de-churrasco","id":"churrasco","nome":"Calculadora de churrasco","conteudo":{"title":"Calculadora de churrasco: quanta carne comprar | BambuFesta","description":"Calcule carne, bebida, carvão e gelo do churrasco pelo número de pessoas e gere a lista de compras. Grátis e sem cadastro.","h1":"Calculadora de churrasco: quanta carne comprar","abertura":"Vai fazer churrasco e não sabe quanta carne comprar para não faltar nem sobrar demais? Informe quantas pessoas vão, separando adultos e crianças, e a calculadora estima carnes, acompanhamentos, bebidas, carvão e gelo para a turma. No fim, você sai com uma lista de compras pronta para levar ao mercado ou açougue. Tudo roda no seu navegador, grátis e sem cadastro: nenhum dado sai do seu aparelho. Ajuste conforme o perfil da turma, porque churrasco de almoço de família e churrasco de amigos pedem quantidades diferentes.","comoUsar":["Informe quantos adultos e crianças vão ao churrasco.","Ajuste o que será servido: carnes, acompanhamentos e bebidas.","Confira as quantidades calculadas e use a lista de compras."],"limitacoes":"As quantidades são estimativas médias por pessoa: turma que come muito, churrasco longo ou muitos acompanhamentos mudam a conta. Considere o apetite dos convidados e, na dúvida, compre um pouco a mais de itens que podem ser guardados. Preços não são calculados, pois variam por cidade e mercado.","faq":[{"q":"A calculadora considera crianças?","a":"Sim. Você informa adultos e crianças separados, e a conta usa porções menores para as crianças."},{"q":"Ela calcula bebida, carvão e gelo também?","a":"Sim. Além das carnes, estima bebidas, carvão e gelo para o número de pessoas."},{"q":"Preciso me cadastrar para usar?","a":"Não. É grátis, sem cadastro, e roda direto no navegador."}],"relacionadas":["calculadora-de-festa","checklist-de-festa","convite-digital","amigo-secreto"]}},{"site":"festa","slug":"calculadora-de-festa","id":"festa","nome":"Calculadora de festa/aniversário","conteudo":null},{"site":"festa","slug":"convite-digital","id":"convite","nome":"Convite digital","conteudo":null},{"site":"festa","slug":"contagem-regressiva","id":"countdown","nome":"Contagem regressiva","conteudo":null},{"site":"festa","slug":"lista-de-presentes","id":"presentes","nome":"Lista de presentes","conteudo":null},{"site":"festa","slug":"amigo-secreto","id":"amigo-secreto","nome":"Amigo secreto","conteudo":null},{"site":"festa","slug":"checklist-de-festa","id":"checklist","nome":"Checklist","conteudo":null},{"site":"saude","slug":"calculadora-imc","id":"imc","nome":"IMC","conteudo":{"title":"Calculadora de IMC online grátis | BambuSaúde","description":"Calcule seu índice de massa corporal pelo peso e altura e veja a faixa correspondente. Grátis, sem cadastro e no navegador.","h1":"Calculadora de IMC online grátis","abertura":"Quer saber se seu peso está dentro da faixa considerada saudável para sua altura? Informe peso e altura e a calculadora mostra seu índice de massa corporal, o IMC, e em qual faixa ele se encaixa: abaixo do peso, peso normal, sobrepeso ou obesidade. É a conta usada como triagem rápida em consulta, academia e exame admissional. Tudo roda no seu navegador, grátis e sem cadastro: seus dados de saúde não são enviados para servidor nenhum. Use o resultado como ponto de partida para conversar com um profissional de saúde, não como diagnóstico.","comoUsar":["Informe seu peso em quilos.","Informe sua altura em metros ou centímetros.","Veja o IMC calculado e a faixa correspondente."],"limitacoes":"O IMC é uma estimativa simples que não diferencia músculo de gordura: atleta musculoso pode cair em faixa alta sem excesso de gordura, e pessoa com pouca massa muscular pode ter IMC normal com gordura alta. Ele não substitui avaliação médica, exames nem acompanhamento com profissional de saúde. Para crianças, gestantes e idosos, a interpretação é diferente.","faq":[{"q":"IMC alto significa que estou doente?","a":"Não necessariamente. É um sinal de triagem para investigar com um profissional, não um diagnóstico."},{"q":"A calculadora serve para criança?","a":"Não. Para crianças e adolescentes, a avaliação usa curvas por idade e sexo, feita por profissional de saúde."},{"q":"Meus dados são enviados para algum servidor?","a":"Não. O cálculo acontece no seu navegador e nada sai do aparelho."}],"relacionadas":["calorias-por-dia","peso-ideal","quanta-agua-beber","frequencia-cardiaca"]}},{"site":"saude","slug":"calorias-por-dia","id":"calorias","nome":"Calorias/macros","conteudo":null},{"site":"saude","slug":"quanta-agua-beber","id":"agua","nome":"Água por dia","conteudo":null},{"site":"saude","slug":"calculadora-do-sono","id":"sono","nome":"Ciclos de sono","conteudo":null},{"site":"saude","slug":"frequencia-cardiaca","id":"frequencia","nome":"Frequência cardíaca","conteudo":null},{"site":"saude","slug":"peso-ideal","id":"peso-ideal","nome":"Peso ideal/gordura corporal","conteudo":null},{"site":"saude","slug":"calculadora-de-gravidez","id":"gravidez","nome":"Gravidez/DPP","conteudo":null},{"site":"saude","slug":"converter-exames","id":"exames","nome":"Glicose/colesterol/pressão","conteudo":null},{"site":"meme","slug":"gerador-de-memes","id":"meme","nome":"Gerador de memes","conteudo":null},{"site":"meme","slug":"figurinha-whatsapp","id":"sticker","nome":"Figurinha WhatsApp","conteudo":{"title":"Criar figurinha para WhatsApp online grátis | BambuMeme","description":"Transforme foto ou imagem em figurinha do WhatsApp em WebP 512x512, abaixo de 100 KB, direto no navegador e sem cadastro.","h1":"Criar figurinha para WhatsApp online grátis","abertura":"Quer transformar aquela foto engraçada em figurinha para mandar nos grupos? Selecione a imagem aqui, recorte do jeito que quiser e baixe a figurinha já no formato que o WhatsApp aceita: WebP de 512x512 pixels e abaixo de 100 KB. Sem instalar aplicativo cheio de propaganda e sem cadastro. Tudo roda no seu navegador: sua foto não é enviada para servidor nenhum, o que importa quando a figurinha é de gente conhecida. Depois é só adicionar a figurinha ao WhatsApp pelo próprio aparelho e sair usando nas conversas.","comoUsar":["Selecione a foto ou imagem que vai virar figurinha.","Recorte e ajuste a imagem no quadrado da figurinha.","Baixe o arquivo WebP e adicione ao WhatsApp no seu aparelho."],"limitacoes":"A figurinha sai em WebP 512x512 e abaixo de 100 KB, como o WhatsApp exige; imagem com muito detalhe pode perder um pouco de nitidez para caber no limite. A ferramenta gera o arquivo da figurinha; adicionar ao WhatsApp e montar pacote é feito no aparelho, conforme o que cada celular permite.","faq":[{"q":"A figurinha já sai no tamanho certo?","a":"Sim. Sai em 512x512 pixels, em WebP e abaixo de 100 KB, que é o formato aceito pelo WhatsApp."},{"q":"Minha foto é enviada para algum servidor?","a":"Não. A figurinha é gerada no seu navegador e a foto não sai do aparelho."},{"q":"Posso fazer figurinha de qualquer imagem?","a":"Pode: foto, desenho, print ou imagem baixada. Só cuide dos direitos de imagem de outras pessoas ao compartilhar."}],"relacionadas":["gerador-de-memes","status-whatsapp","molduras-e-baloes","criador-de-avatar"]}},{"site":"meme","slug":"status-whatsapp","id":"story","nome":"Status/story 9:16","conteudo":null},{"site":"meme","slug":"molduras-e-baloes","id":"frame","nome":"Molduras/balões","conteudo":null},{"site":"meme","slug":"criador-de-avatar","id":"avatar","nome":"Avatar","conteudo":null},{"site":"estudo","slug":"pomodoro-online","id":"pomodoro","nome":"Pomodoro","conteudo":null},{"site":"estudo","slug":"flashcards","id":"flashcards","nome":"Flashcards","conteudo":null},{"site":"estudo","slug":"tabuada","id":"tabuada","nome":"Tabuada","conteudo":null},{"site":"estudo","slug":"simulado-enem","id":"enem","nome":"Simulado ENEM","conteudo":null},{"site":"estudo","slug":"conversor-de-unidades","id":"unidades","nome":"Conversor de unidades","conteudo":null},{"site":"estudo","slug":"cronometro-de-prova","id":"prova","nome":"Cronômetro de prova","conteudo":null},{"site":"estudo","slug":"plano-de-estudos","id":"plano","nome":"Plano de estudos","conteudo":null},{"site":"estudo","slug":"media-escolar","id":"media","nome":"Média escolar","conteudo":null},{"site":"casa","slug":"calculadora-de-tinta","id":"tinta","nome":"Tinta","conteudo":null},{"site":"casa","slug":"calculadora-de-piso","id":"piso","nome":"Piso","conteudo":null},{"site":"casa","slug":"calculadora-de-concreto","id":"concreto","nome":"Concreto","conteudo":null},{"site":"casa","slug":"calculadora-de-tijolos","id":"tijolos","nome":"Tijolos/blocos","conteudo":null},{"site":"casa","slug":"custo-de-energia","id":"energia","nome":"Energia kWh","conteudo":null},{"site":"casa","slug":"checklist-de-mudanca","id":"mudanca","nome":"Checklist de mudança","conteudo":null},{"site":"casa","slug":"calculadora-de-reboco","id":"reboco","nome":"Reboco/contrapiso","conteudo":null},{"site":"casa","slug":"calculadora-de-telhas","id":"telhas","nome":"Telhas","conteudo":null},{"site":"receita","slug":"conversor-de-medidas-culinarias","id":"medidas","nome":"Medidas de cozinha","conteudo":null},{"site":"receita","slug":"ajustar-porcoes-de-receita","id":"porcoes","nome":"Ajustar porções","conteudo":null},{"site":"receita","slug":"lista-de-compras","id":"compras","nome":"Lista de compras","conteudo":null},{"site":"receita","slug":"timer-de-cozinha","id":"timer","nome":"Timer de cozinha","conteudo":null},{"site":"receita","slug":"temperatura-do-forno","id":"forno","nome":"Temperatura do forno","conteudo":null},{"site":"receita","slug":"substituicoes-de-ingredientes","id":"substituicoes","nome":"Substituições","conteudo":null},{"site":"receita","slug":"custo-de-receita","id":"custo","nome":"Custo/preço de venda","conteudo":null},{"site":"receita","slug":"conversor-peso-volume","id":"conversor","nome":"Peso e volume","conteudo":null},{"site":"fipe","slug":"tabela-fipe-pela-placa","id":"placa","nome":"Tabela FIPE pela placa","conteudo":{"title":"Consultar tabela FIPE pela placa grátis | FipeFácil","description":"Descubra o valor FIPE do veículo só digitando a placa, grátis e sem cadastro. Consulta online com preço de referência atualizado.","h1":"Consultar a tabela FIPE pela placa","abertura":"Quer saber quanto vale um carro, moto ou caminhão sem decorar modelo, ano e versão exatos? Digite a placa aqui e o FipeFácil identifica o veículo e mostra o valor da tabela FIPE correspondente, com o código FIPE do modelo. É o jeito rápido de conferir preço antes de comprar, vender, anunciar ou negociar com a loja, sem errar a versão na busca manual. A consulta é gratuita, sem cadastro, e feita online na hora. Quando há mais de um modelo possível para a placa, você escolhe o correto na lista.","comoUsar":["Digite a placa do veículo, no formato antigo ou Mercosul.","Aguarde a consulta online identificar o veículo.","Confira o modelo e o valor FIPE; se aparecer mais de um, escolha o correto."],"limitacoes":"A consulta depende de serviço online e pode demorar um pouco na primeira busca do dia. Placa digitada errada ou veículo muito antigo pode não ser encontrado; nesse caso, use a busca manual por marca, modelo e ano. O valor FIPE é preço médio de referência: o preço real varia com estado de conservação, quilometragem e região.","faq":[{"q":"A consulta pela placa é grátis mesmo?","a":"Sim. Sem cadastro e sem pagar por consulta."},{"q":"Funciona com placa Mercosul?","a":"Sim. Aceita placa no formato Mercosul e no formato antigo."},{"q":"O valor FIPE é o preço de venda do meu carro?","a":"É a referência média do mercado. Carro bem cuidado e com baixa quilometragem costuma valer mais; carro com detalhes, menos."}],"relacionadas":["consultar-tabela-fipe","calcular-ipva"]}},{"site":"fipe","slug":"consultar-tabela-fipe","id":"manual","nome":"Busca manual FIPE","conteudo":null},{"site":"fipe","slug":"calcular-ipva","id":"ipva","nome":"IPVA estimado","conteudo":null}]};

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// JSON seguro dentro de <script>: escapa "<" (mata "</script>") e separadores.
const jsonSeguro = (obj) =>
  JSON.stringify(obj).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

function texto(...valores) {
  for (const v of valores) if (typeof v === "string" && v.trim()) return v.trim();
  return "";
}

function listaTextos(v) {
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean);
  if (typeof v === "string" && v.trim())
    return v.split(/\r?\n+/).map((x) => x.replace(/^\s*(?:\d+[.)]|[-•])\s*/, "").trim()).filter(Boolean);
  return [];
}

function decodificar(seg) {
  try { return decodeURIComponent(seg); } catch { return seg; }
}

// ---------------------------------------------------------------------------
// Normalização dos dados (ferramentas.json) — tolerante a variantes de schema
// ---------------------------------------------------------------------------

function normalizarConteudo(bruto) {
  if (!bruto || typeof bruto !== "object") return null;
  const faqBruta = bruto.faq || bruto.perguntas || bruto.perguntasFrequentes || bruto.questions || [];
  const faq = (Array.isArray(faqBruta) ? faqBruta : [])
    .map((f) => ({
      pergunta: texto(f?.pergunta, f?.q, f?.question, f?.titulo),
      resposta: texto(f?.resposta, f?.a, f?.answer, f?.texto),
    }))
    .filter((f) => f.pergunta && f.resposta);
  const relacionadasBrutas =
    bruto.relacionadas || bruto.related || bruto.vejaTambem || bruto.relacionados || [];
  const relacionadas = (Array.isArray(relacionadasBrutas) ? relacionadasBrutas : [])
    .map((r) => (typeof r === "string" ? r : texto(r?.slug, r?.id, r?.url)))
    .map((r) => r.replace(/^\/+|\/+$/g, "").split("/").pop())
    .filter(Boolean);
  const limitacoesLista = listaTextos(bruto.limitacoes || bruto.limitacao || bruto.limitations);
  const conteudo = {
    titulo: texto(bruto.titulo, bruto.title, bruto.tituloSeo, bruto.seoTitle),
    descricao: texto(bruto.descricao, bruto.description, bruto.metaDescription, bruto.descricaoSeo),
    h1: texto(bruto.h1, bruto.cabecalho),
    abertura: texto(bruto.abertura, bruto.introducao, bruto.intro, bruto.texto, bruto.resumo),
    comoUsar: listaTextos(bruto.comoUsar || bruto.como_usar || bruto.passos || bruto.steps),
    limitacoes: limitacoesLista,
    faq,
    relacionadas,
  };
  const temAlgo =
    conteudo.titulo || conteudo.descricao || conteudo.h1 || conteudo.abertura ||
    conteudo.comoUsar.length || conteudo.limitacoes.length || conteudo.faq.length;
  return temAlgo ? conteudo : null;
}

function normalizarFerramenta(bruta, slugDoMapa) {
  if (!bruta || typeof bruta !== "object") return null;
  let slug = texto(bruta.slug, slugDoMapa);
  if (!slug && typeof bruta.url === "string")
    slug = bruta.url.replace(/^\/+|\/+$/g, "").split("/").pop() || "";
  slug = slug.toLowerCase();
  if (!slug) return null;
  const id = texto(bruta.id, bruta.idInterno, bruta.interno, bruta.toolId) || slug;
  const nome = texto(bruta.nome, bruta.name, bruta.titulo, bruta.title) || slug.replace(/-/g, " ");
  // Conteúdo pode vir em "conteudo"/"content" ou direto nos campos da ferramenta.
  const conteudo =
    normalizarConteudo(bruta.conteudo || bruta.content) ||
    (bruta.abertura || bruta.faq || bruta.comoUsar || bruta.limitacoes
      ? normalizarConteudo(bruta)
      : null);
  return { id, slug, nome, conteudo };
}

function normalizarDados(dados) {
  const porSite = new Map(); // slug do site -> { ferramentas: Map, lista: [] }
  if (!dados || typeof dados !== "object") return porSite;

  const registrar = (slugSite, listaBruta) => {
    if (!SITE_POR_SLUG.has(slugSite) || !listaBruta) return;
    const itens = Array.isArray(listaBruta)
      ? listaBruta.map((f) => normalizarFerramenta(f))
      : Object.entries(listaBruta).map(([slug, f]) => normalizarFerramenta(f, slug));
    const existente = porSite.get(slugSite);
    const ferramentas = existente ? existente.ferramentas : new Map();
    for (const f of itens) if (f && !ferramentas.has(f.slug)) ferramentas.set(f.slug, f);
    if (ferramentas.size) porSite.set(slugSite, { ferramentas, lista: [...ferramentas.values()] });
  };

  const ferramentasDe = (site) =>
    site?.ferramentas || site?.tools || site?.paginas || site?.itens || site?.items;

  const raiz = dados.sites || dados.sitios || dados;
  if (Array.isArray(raiz)) {
    for (const site of raiz) registrar(texto(site?.slug, site?.id).toLowerCase(), ferramentasDe(site));
  } else if (raiz && typeof raiz === "object") {
    for (const [slug, site] of Object.entries(raiz)) {
      if (Array.isArray(site)) registrar(slug.toLowerCase(), site);
      else registrar(slug.toLowerCase(), ferramentasDe(site));
    }
  }
  // Lista plana de ferramentas com campo de site (formato atual do
  // ferramentas.json: { sites: {...}, ferramentas: [{ site, slug, ... }] }).
  if (Array.isArray(dados.ferramentas)) {
    const agrupadas = new Map();
    for (const f of dados.ferramentas) {
      const slugSite = texto(f?.site, f?.siteSlug).toLowerCase();
      if (!agrupadas.has(slugSite)) agrupadas.set(slugSite, []);
      agrupadas.get(slugSite).push(f);
    }
    for (const [slugSite, lista] of agrupadas) registrar(slugSite, lista);
  }
  return porSite;
}

const FERRAMENTAS = normalizarDados(DADOS);

// ---------------------------------------------------------------------------
// Páginas amigáveis (404 / 502 / 405)
// ---------------------------------------------------------------------------

function paginaErro(status, titulo, mensagem) {
  const links = SITES.map(
    (s) => `<li><a href="https://${DOMINIO}/${s.slug}/">${esc(s.nome)}</a></li>`
  ).join("");
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(titulo)} | Portal Bambu</title>
<style>
:root{color-scheme:light dark}
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.55;background:#eef1f8;color:#141a2e}
main{max-width:760px;margin:0 auto;padding:40px 20px 56px}
a{color:#0b5cad}
ul{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px 20px;padding:0;list-style:none}
@media(prefers-color-scheme:dark){body{background:#0d1120;color:#eef1fb}a{color:#7dd3fc}}
</style>
</head>
<body>
<main>
<p><a href="https://${DOMINIO}/">Portal Bambu</a></p>
<h1>${esc(titulo)}</h1>
<p>${esc(mensagem)}</p>
<h2>Sites do Portal Bambu</h2>
<ul>${links}</ul>
</main>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      ...(status === 405 ? { allow: "GET, HEAD" } : {}),
    },
  });
}

const naoEncontrado = () =>
  paginaErro(404, "Página não encontrada", "O endereço que você abriu não existe no Portal Bambu. Confira o link ou escolha um dos sites abaixo.");

const erroOrigem = () =>
  paginaErro(502, "Site temporariamente indisponível", "Não consegui carregar esta página agora. Tente de novo em alguns instantes ou escolha outro site do Portal Bambu.");

// ---------------------------------------------------------------------------
// Proxy para a origem (GitHub Pages)
// ---------------------------------------------------------------------------

async function buscarOrigem(urlOrigem, request) {
  const ehHtml = !EXT_ESTATICA.test(new URL(urlOrigem).pathname) || urlOrigem.endsWith(".html");
  return fetch(urlOrigem, {
    method: request.method === "HEAD" ? "GET" : request.method,
    headers: { accept: request.headers.get("accept") || "*/*" },
    redirect: "follow",
    cf: { cacheTtl: ehHtml ? 300 : 3600, cacheEverything: true },
  });
}

// Passa a resposta da origem preservando status e headers (downloads etc.).
// HTML ganha Cache-Control sensato; o corpo só é tocado na injeção SEO.
function respostaProxy(respostaOrigem, request) {
  const headers = new Headers(respostaOrigem.headers);
  const tipo = headers.get("content-type") || "";
  if (tipo.includes("text/html"))
    headers.set("cache-control", "public, max-age=0, must-revalidate, s-maxage=300");
  const corpo = request.method === "HEAD" ? null : respostaOrigem.body;
  return new Response(corpo, { status: respostaOrigem.status, headers });
}

async function servirOrigem(urlOrigem, request, { erroSeFalhar = true } = {}) {
  let resposta;
  try {
    resposta = await buscarOrigem(urlOrigem, request);
  } catch {
    return erroOrigem();
  }
  if (erroSeFalhar && !resposta.ok) return erroOrigem();
  return respostaProxy(resposta, request);
}

// Método diferente de GET/HEAD: passa direto para a origem correspondente.
async function passarMetodo(urlOrigem, request) {
  try {
    const resposta = await fetch(urlOrigem, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      redirect: "manual",
    });
    return new Response(resposta.body, { status: resposta.status, headers: resposta.headers });
  } catch {
    return erroOrigem();
  }
}

function redirecionar(urlDestino) {
  return new Response(null, {
    status: 301,
    headers: { location: urlDestino, "cache-control": "public, max-age=3600" },
  });
}

// ---------------------------------------------------------------------------
// Página de ferramenta: SEO + conteúdo indexável injetados no app
// ---------------------------------------------------------------------------

function montarSeo(site, ferramenta) {
  const c = ferramenta.conteudo;
  const url = `https://${DOMINIO}/${site.slug}/${ferramenta.slug}/`;
  const urlSite = `https://${DOMINIO}/${site.slug}/`;
  const h1 = c?.h1 || (/\bonline\b/i.test(ferramenta.nome) ? ferramenta.nome : `${ferramenta.nome} online grátis`);
  const titulo = c?.titulo || `${ferramenta.nome} online grátis | ${site.nome}`;
  const descricao =
    c?.descricao || `${ferramenta.nome} no ${site.nome}: ferramenta online grátis do Portal Bambu, direto no navegador e sem cadastro.`;

  // Relacionadas: as do JSON (slug ou id); sem lista válida, irmãs do site.
  const dadosSite = FERRAMENTAS.get(site.slug);
  let relacionadas = [];
  if (c?.relacionadas?.length && dadosSite) {
    for (const ref of c.relacionadas) {
      const achada =
        dadosSite.ferramentas.get(ref.toLowerCase()) ||
        dadosSite.lista.find((f) => f.id === ref);
      if (achada && achada.slug !== ferramenta.slug && !relacionadas.includes(achada))
        relacionadas.push(achada);
    }
  }
  if (!relacionadas.length && dadosSite)
    relacionadas = dadosSite.lista.filter((f) => f.slug !== ferramenta.slug).slice(0, 6);

  const grafo = [
    {
      "@type": "WebApplication",
      name: h1,
      url,
      description: descricao,
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Web",
      inLanguage: "pt-BR",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0", priceCurrency: "BRL" },
      publisher: { "@type": "Organization", name: "Portal Bambu", url: `https://${DOMINIO}/` },
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Portal Bambu", item: `https://${DOMINIO}/` },
        { "@type": "ListItem", position: 2, name: site.nome, item: urlSite },
        { "@type": "ListItem", position: 3, name: h1, item: url },
      ],
    },
  ];
  if (c?.faq?.length) {
    grafo.push({
      "@type": "FAQPage",
      mainEntity: c.faq.map((f) => ({
        "@type": "Question",
        name: f.pergunta,
        acceptedAnswer: { "@type": "Answer", text: f.resposta },
      })),
    });
  }

  const scriptInicial = `<script>window.__BAMBU_INITIAL_TOOL__=${jsonSeguro(ferramenta.id)};</script>`;

  const headTags = [
    `<title>${esc(titulo)}</title>`,
    `<meta name="description" content="${esc(descricao)}">`,
    `<link rel="canonical" href="${esc(url)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${esc(titulo)}">`,
    `<meta property="og:description" content="${esc(descricao)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta name="twitter:card" content="summary">`,
    `<meta name="twitter:title" content="${esc(titulo)}">`,
    `<meta name="twitter:description" content="${esc(descricao)}">`,
    `<script type="application/ld+json">${jsonSeguro({ "@context": "https://schema.org", "@graph": grafo })}</script>`,
  ].join("\n");

  // Bloco de conteúdo indexável (visível para o visitante e para o robô).
  const partes = [];
  partes.push(
    `<nav class="bst-crumbs" aria-label="Você está aqui">` +
      `<a href="https://${DOMINIO}/">Portal Bambu</a> › ` +
      `<a href="${esc(urlSite)}">${esc(site.nome)}</a> › ` +
      `<span aria-current="page">${esc(h1)}</span></nav>`
  );
  partes.push(`<h1>${esc(h1)}</h1>`);
  if (c?.abertura) partes.push(`<p>${esc(c.abertura)}</p>`);
  if (c?.comoUsar?.length) {
    partes.push(
      `<h2>Como usar</h2><ol>${c.comoUsar.map((p) => `<li>${esc(p)}</li>`).join("")}</ol>`
    );
  }
  if (c?.limitacoes?.length) {
    partes.push(
      c.limitacoes.length === 1
        ? `<h2>Limitações</h2><p>${esc(c.limitacoes[0])}</p>`
        : `<h2>Limitações</h2><ul>${c.limitacoes.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`
    );
  }
  if (c?.faq?.length) {
    partes.push(
      `<h2>Perguntas frequentes</h2>` +
        c.faq
          .map((f) => `<details><summary>${esc(f.pergunta)}</summary><p>${esc(f.resposta)}</p></details>`)
          .join("")
    );
  }
  if (relacionadas.length) {
    partes.push(
      `<h2>Ferramentas relacionadas</h2><div class="bst-rel">` +
        relacionadas
          .map((f) => `<a href="/${site.slug}/${f.slug}/">${esc(f.nome)}</a>`)
          .join("") +
        `</div>`
    );
  }
  partes.push(
    `<p class="bst-links"><a href="${esc(urlSite)}">Todas as ferramentas do ${esc(site.nome)}</a> · ` +
      `<a href="https://${DOMINIO}/">Portal Bambu</a></p>`
  );

  const bloco = `<section class="bambu-seo-tool" aria-label="Sobre esta ferramenta">
<style>
.bambu-seo-tool{max-width:880px;margin:0 auto;padding:24px 20px 48px;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.6;color:inherit}
.bambu-seo-tool h1{font-size:clamp(26px,5vw,38px);line-height:1.15;margin:10px 0 12px}
.bambu-seo-tool h2{font-size:20px;margin:28px 0 8px}
.bambu-seo-tool .bst-crumbs{font-size:14px}
.bambu-seo-tool a{color:#0b5cad}
.bambu-seo-tool ol li,.bambu-seo-tool ul li{margin:6px 0}
.bambu-seo-tool details{border-top:1px solid rgba(127,127,127,.35);padding:12px 0}
.bambu-seo-tool summary{font-weight:700;cursor:pointer}
.bambu-seo-tool .bst-rel{display:flex;flex-wrap:wrap;gap:10px}
.bambu-seo-tool .bst-rel a{border:1px solid rgba(127,127,127,.45);border-radius:999px;padding:8px 14px;text-decoration:none;color:inherit}
.bambu-seo-tool .bst-links{margin-top:32px;font-size:14px}
@media(prefers-color-scheme:dark){.bambu-seo-tool a{color:#7dd3fc}.bambu-seo-tool .bst-rel a{color:inherit}}
</style>
${partes.join("\n")}
</section>`;

  return { url, titulo, descricao, h1, scriptInicial, headTags, bloco };
}

// Seletores do head antigo do app que são removidos antes de injetar os novos
// (evita title/meta/canonical/OG/Twitter/JSON-LD duplicados).
const SELETORES_REMOVER = [
  "title",
  'meta[name="description"]',
  'link[rel="canonical"]',
  'meta[property="og:type"]',
  'meta[property="og:title"]',
  'meta[property="og:description"]',
  'meta[property="og:url"]',
  'meta[name="twitter:card"]',
  'meta[name="twitter:title"]',
  'meta[name="twitter:description"]',
  'meta[property="twitter:title"]',
  'meta[property="twitter:description"]',
  'script[type="application/ld+json"]',
];

function injetarComHtmlRewriter(resposta, seo) {
  let blocoInserido = false;
  const rewriter = new HTMLRewriter()
    .onDocument({
      comments(comentario) {
        if (!blocoInserido && comentario.text.includes("bambu:seo-tool")) {
          comentario.replace(seo.bloco, { html: true });
          blocoInserido = true;
        }
      },
    })
    .on("head", {
      element(el) {
        // __BAMBU_INITIAL_TOOL__ no início do head, antes dos scripts do app.
        el.prepend(seo.scriptInicial, { html: true });
        el.append(seo.headTags, { html: true });
      },
    })
    .on("body", {
      element(el) {
        // Sem âncora <!-- bambu:seo-tool -->, o bloco entra antes de </body>.
        if (!blocoInserido) {
          el.append(seo.bloco, { html: true });
          blocoInserido = true;
        }
      },
    });
  for (const seletor of SELETORES_REMOVER)
    rewriter.on(seletor, { element: (el) => el.remove() });
  return rewriter.transform(resposta);
}

// Equivalente em string, usado só quando HTMLRewriter não existe no runtime
// (teste local em Node) — em produção na Cloudflare vale o HTMLRewriter.
function injetarComString(html, seo) {
  let saida = html
    .replace(/<title[^>]*>[\s\S]*?<\/title>/i, "")
    .replace(/<meta[^>]+name=["']description["'][^>]*>/gi, "")
    .replace(/<link[^>]+rel=["']canonical["'][^>]*>/gi, "")
    .replace(/<meta[^>]+property=["']og:(?:type|title|description|url)["'][^>]*>/gi, "")
    .replace(/<meta[^>]+(?:name|property)=["']twitter:(?:card|title|description)["'][^>]*>/gi, "")
    .replace(/<script[^>]+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi, "");
  saida = saida.replace(/<head[^>]*>/i, (m) => `${m}\n${seo.scriptInicial}`);
  saida = /<\/head>/i.test(saida)
    ? saida.replace(/<\/head>/i, `${seo.headTags}\n</head>`)
    : `${seo.headTags}\n${saida}`;
  if (/<!--\s*bambu:seo-tool\s*-->/.test(saida))
    saida = saida.replace(/<!--\s*bambu:seo-tool\s*-->/, seo.bloco);
  else if (/<\/body>/i.test(saida)) saida = saida.replace(/<\/body>/i, `${seo.bloco}\n</body>`);
  else saida += seo.bloco;
  return saida;
}

async function servirFerramenta(site, ferramenta, url, request) {
  const urlOrigem = `${ORIGEM}/${site.repo}/${url.search}`;
  let respostaOrigem;
  try {
    respostaOrigem = await buscarOrigem(urlOrigem, request);
  } catch {
    return erroOrigem();
  }
  if (!respostaOrigem.ok) return erroOrigem();

  const tipo = respostaOrigem.headers.get("content-type") || "";
  if (!tipo.includes("text/html")) return respostaProxy(respostaOrigem, request);

  const seo = montarSeo(site, ferramenta);
  try {
    if (typeof HTMLRewriter !== "undefined") {
      const headers = new Headers(respostaOrigem.headers);
      headers.delete("content-length");
      headers.delete("content-encoding");
      headers.set("cache-control", "public, max-age=0, must-revalidate, s-maxage=300");
      const base = new Response(respostaOrigem.body, { status: 200, headers });
      const reescrita = injetarComHtmlRewriter(base, seo);
      return request.method === "HEAD"
        ? new Response(null, { status: 200, headers: reescrita.headers })
        : reescrita;
    }
    const html = await respostaOrigem.text();
    const headers = new Headers(respostaOrigem.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    headers.set("content-type", "text/html; charset=utf-8");
    headers.set("cache-control", "public, max-age=0, must-revalidate, s-maxage=300");
    return new Response(request.method === "HEAD" ? null : injetarComString(html, seo), {
      status: 200,
      headers,
    });
  } catch {
    // Injeção falhou: serve o app puro (busca de novo, o corpo pode ter sido lido).
    return servirOrigem(urlOrigem, request);
  }
}

// ---------------------------------------------------------------------------
// Roteamento
// ---------------------------------------------------------------------------

async function tratar(request) {
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  const caminho = url.pathname;
  const consulta = url.search;
  const metodoLeitura = request.method === "GET" || request.method === "HEAD";

  // www -> apex, preservando path + query.
  if (host === `www.${DOMINIO}`)
    return redirecionar(`https://${DOMINIO}${caminho}${consulta}`);

  // Subdomínios antigos: <site>.portalbambu.com.br[/extra] -> /<site>[/extra]
  if (host.endsWith(`.${DOMINIO}`)) {
    const sub = host.slice(0, -DOMINIO.length - 1);
    if (!SITE_POR_SLUG.has(sub)) return naoEncontrado();
    // Já veio com o prefixo do site (pdf.../pdf/x): não duplica.
    if (caminho === `/${sub}` || caminho.startsWith(`/${sub}/`))
      return redirecionar(`https://${DOMINIO}${caminho}${consulta}`);
    const extra = caminho === "/" ? "/" : caminho;
    return redirecionar(`https://${DOMINIO}/${sub}${extra}${consulta}`);
  }

  // Host desconhecido (preview *.workers.dev, localhost): trata como apex.
  // Portal e arquivos da raiz.
  if (caminho === "/") {
    const destino = `${ORIGEM}/${consulta}`;
    return metodoLeitura ? servirOrigem(destino, request) : passarMetodo(destino, request);
  }
  if (ARQUIVOS_RAIZ.has(caminho)) {
    const destino = `${ORIGEM}${caminho}${consulta}`;
    return metodoLeitura
      ? servirOrigem(destino, request, { erroSeFalhar: false })
      : passarMetodo(destino, request);
  }

  // Barra duplicada no meio do caminho: normaliza com redirect.
  if (caminho.includes("//"))
    return redirecionar(`https://${DOMINIO}${caminho.replace(/\/{2,}/g, "/")}${consulta}`);

  const segmentos = caminho.split("/").filter(Boolean).map(decodificar);
  const [primeiro, segundo, ...resto] = segmentos;
  const barraFinal = caminho.endsWith("/");

  // Caminhos antigos de repo: /bambupdf[/extra] -> /pdf[/extra]
  const siteDoRepo = primeiro ? SITE_POR_REPO.get(primeiro.toLowerCase()) : null;
  if (siteDoRepo) {
    const extra = segmentos.slice(1).join("/");
    const destino = `/${siteDoRepo.slug}/${extra ? extra + (EXT_ESTATICA.test(extra) ? "" : "/") : ""}`;
    return redirecionar(`https://${DOMINIO}${destino}${consulta}`);
  }

  const site = primeiro ? SITE_POR_SLUG.get(primeiro.toLowerCase()) : null;
  if (!site) return metodoLeitura ? naoEncontrado() : paginaErro(405, "Método não permitido", "Este endereço só aceita leitura (GET/HEAD).");

  // Maiúsculas no slug do site: canonicaliza para minúsculas.
  if (primeiro !== site.slug) {
    const restoCaminho = caminho.slice(primeiro.length + 1);
    return redirecionar(`https://${DOMINIO}/${site.slug}${restoCaminho}${consulta}`);
  }

  // /<site> -> /<site>/
  if (segmentos.length === 1) {
    if (!barraFinal) return redirecionar(`https://${DOMINIO}/${site.slug}/${consulta}`);
    const destino = `${ORIGEM}/${site.repo}/${consulta}`;
    return metodoLeitura ? servirOrigem(destino, request) : passarMetodo(destino, request);
  }

  // Arquivo estático do app: /<site>/<arquivo.ext> -> /<repo>/<arquivo.ext>
  if (EXT_ESTATICA.test(caminho)) {
    const destino = `${ORIGEM}/${site.repo}/${segmentos.slice(1).join("/")}${consulta}`;
    return metodoLeitura
      ? servirOrigem(destino, request, { erroSeFalhar: false })
      : passarMetodo(destino, request);
  }

  // Páginas avulsas dentro do repo do site (não são ferramenta do app):
  // /<site>/<pagina>/ serve direto /<repo>/<pagina>/ da origem.
  const PAGINAS_AVULSAS = {
    "negocio/orcamento-sem-prejuizo": true,
    "negocio/confeitaria-sem-prejuizo": true,
    "negocio/kit-churrasqueiro-profissional": true,
    "negocio/marmitas-sem-prejuizo": true,
    "negocio/kit-buffet-festa-infantil": true,
    "negocio/kit-eletricista-profissional": true,
    "negocio/reforma-sem-prejuizo": true,
    "negocio/salao-barbearia-sem-prejuizo": true,
    "negocio/mei-organizado": true,
    "negocio/kits": true,
  };
  if (PAGINAS_AVULSAS[`${site.slug}/${segundo.toLowerCase()}`]) {
    if (resto.length > 0)
      return metodoLeitura ? naoEncontrado() : paginaErro(405, "Método não permitido", "Este endereço só aceita leitura (GET/HEAD).");
    if (segundo !== segundo.toLowerCase() || !barraFinal)
      return redirecionar(`https://${DOMINIO}/${site.slug}/${segundo.toLowerCase()}/${consulta}`);
    const destino = `${ORIGEM}/${site.repo}/${segundo.toLowerCase()}/${consulta}`;
    return metodoLeitura ? servirOrigem(destino, request) : passarMetodo(destino, request);
  }

  // /<site>/<ferramenta>[/] — qualquer coisa além disso é 404.
  if (resto.length > 0)
    return metodoLeitura ? naoEncontrado() : paginaErro(405, "Método não permitido", "Este endereço só aceita leitura (GET/HEAD).");

  const dadosSite = FERRAMENTAS.get(site.slug);
  const ferramenta = dadosSite?.ferramentas.get(segundo.toLowerCase());
  if (!ferramenta) {
    // Sem dados embutidos ou ferramenta inexistente neste site.
    return metodoLeitura ? naoEncontrado() : paginaErro(405, "Método não permitido", "Este endereço só aceita leitura (GET/HEAD).");
  }
  if (segundo !== ferramenta.slug || !barraFinal)
    return redirecionar(`https://${DOMINIO}/${site.slug}/${ferramenta.slug}/${consulta}`);

  if (!metodoLeitura) return passarMetodo(`${ORIGEM}/${site.repo}/${consulta}`, request);
  return servirFerramenta(site, ferramenta, url, request);
}

export default {
  async fetch(request) {
    try {
      return await tratar(request);
    } catch {
      return erroOrigem();
    }
  },
};
