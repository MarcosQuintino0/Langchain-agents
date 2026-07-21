# Segurança e acessos

A automação escreve em outros repositórios. Por isso, o desenho usa privilégio mínimo, segredo
restrito e revisão humana obrigatória.

## Modelo de ameaça resumido

| Risco | Controle |
| --- | --- |
| Token vazar em log | Variável masked + hidden; script redige segredo em erros. |
| Pipeline não autorizada usar token | Variável protegida, `master` protegida e tag `v*` protegida. |
| Bot alterar `develop` diretamente | O código só envia `automation/*`; branch de destino protegida bloqueia push direto. |
| Projeto não relacionado acessar token | Variável no projeto central, não no grupo inteiro. |
| Skill adulterada no consumidor | Hash, lock, MR e histórico Git. |
| QA pessoal virar dependência da automação | Service account, nunca token pessoal. |

## Privilégio mínimo

O bot precisa:

- criar uma tag protegida no catálogo central quando a job manual for acionada;
- ler o consumidor;
- criar branch não protegida;
- fazer push nessa branch;
- consultar e criar MR pela API.

Ele não precisa:

- fazer merge;
- alterar configuração do projeto;
- gerenciar membros;
- criar runner;
- acessar registry;
- alterar backend.

## Escopo do token

Para o token pessoal da service account, `api` cobre API e Git-over-HTTP. Não selecione
`manage_runner`, `create_runner`, `ai_features`, registry ou administração.

!!! note "Por que o usuário pode aparecer com `write_repository` também?"
    `write_repository` é redundante quando o personal access token já possui `api`. Não é preciso
    recriar imediatamente, mas novas credenciais devem usar somente o necessário.

## Proteção de tags

O token é protegido, então só aparece em pipeline de branch ou tag protegida. A `master` deve ser
protegida. O wildcard `v*` deve permitir que a service account crie a tag pela API, além das pessoas
autorizadas pela governança do time.

Sem essa combinação, podem acontecer dois erros:

- `master` não protegida: o token não chega à job manual de release;
- bot fora da regra de `v*`: a API rejeita a criação da tag;
- tag não protegida: o token não chega à pipeline de publicação;
- variável não protegida: pipelines comuns recebem um segredo que não precisam usar.

## Proteção no consumidor

Recomendação para `develop`/`main`/`master`:

- merge somente por MR;
- push direto desabilitado conforme política;
- aprovação exigida quando aplicável;
- política de aprovação que impeça o bot de aprovar/mesclar a própria alteração;
- branch `automation/*` temporária e removível após merge.

O publicador não chama endpoint de merge. Mesmo assim, a configuração do GitLab deve manter a
separação de funções; não dependa apenas do título `Developer`, pois permissões efetivas também
variam com a proteção de branch e as regras de aprovação do projeto.

## Segredos em imagens, chat e tickets

Não compartilhe:

- valor do token;
- tela com o token revelado;
- variável copiada do GitLab;
- URL contendo credencial;
- comando com token embutido.

Uma captura mostrando apenas pontos mascarados e metadados do token é aceitável. Se houver dúvida
de exposição, revogue e gere outro.

## Resposta a incidente de token

1. Revogue o token imediatamente.
2. Mantenha `QA_SKILLS_PUBLISH_ENABLED=false` durante a análise.
3. Verifique uso, horário e IP no inventário de credenciais do GitLab.
4. Revise branches e MRs criados pela service account.
5. Gere novo token com escopo mínimo.
6. Atualize a variável oculta.
7. Faça teste controlado com nova PATCH.
8. Documente causa e prevenção sem registrar o segredo.

## Expiração

Use data de expiração conforme política da empresa e configure um lembrete antes dela. A expiração
do membro no consumidor e a do token podem ser alinhadas; a primeira que vencer interromperá a
publicação.
