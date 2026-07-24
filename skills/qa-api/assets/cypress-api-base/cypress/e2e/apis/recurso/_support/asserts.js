// Invariantes repetidas do recurso. Este arquivo recebe respostas prontas e nunca faz requests.
import { BaseAssert } from "../../../../support/api/asserts.base.js";
import { validarFixtureContraSchema } from "../../../../support/api/schema.js";

const STATUS = Object.freeze({
  criacao: 201,
  consulta: 200,
  atualizacao: 200,
  exclusao: 204,
  upload: 201,
  download: 200,
});

const ERROS = Object.freeze({
  nomeObrigatorio: Object.freeze({
    status: 400,
    codigo: "VALIDATION_ERROR",
    campo: "nome",
    mensagem: "nome é obrigatório",
  }),
  corpoInvalido: Object.freeze({
    status: 400,
    codigo: "INVALID_BODY",
    mensagem: "corpo da requisição inválido",
  }),
  semAutenticacao: Object.freeze({
    status: 401,
    codigo: "AUTHENTICATION_REQUIRED",
    mensagem: "autenticação obrigatória",
  }),
  semPermissao: Object.freeze({
    status: 403,
    codigo: "ACCESS_DENIED",
    mensagem: "acesso negado",
  }),
  naoEncontrado: Object.freeze({
    status: 404,
    codigo: "RESOURCE_NOT_FOUND",
    mensagem: "recurso não encontrado",
  }),
});

const CAMPOS_PERSISTIDOS = ["nome", "descricao"];
const SCHEMAS = Object.freeze({
  recurso: "schemas/recurso/recurso.schema.json",
  lista: "schemas/recurso/lista.schema.json",
  erro: "schemas/recurso/erro.schema.json",
  arquivo: "schemas/recurso/arquivo.schema.json",
});

const validarSchema = ({ resposta, fixture, nome }) =>
  validarFixtureContraSchema({
    fixture,
    valor: resposta.body,
    nome,
  });

const validarCamposPersistidos = ({ corpo, esperado, id, origem }) => {
  expect(corpo.id, `${origem} deve retornar o ID do mesmo recurso`).to.equal(id);
  for (const campo of CAMPOS_PERSISTIDOS) {
    expect(corpo[campo], `${origem} deve refletir o valor persistido de ${campo}`).to.deep.equal(
      esperado[campo],
    );
  }
};

const validarErro = ({ resposta, erro, nome }) => {
  BaseAssert.status(resposta, erro.status, `${nome} deve retornar o status de erro confirmado`);
  return validarSchema({
    resposta,
    fixture: SCHEMAS.erro,
    nome: `resposta de ${nome}`,
  }).then(() => {
    BaseAssert.erroContratual(resposta, erro);
  });
};

const criacaoPersistida = ({ resposta, consulta, enviado }) => {
  BaseAssert.status(resposta, STATUS.criacao, "criação deve retornar o status HTTP confirmado");
  BaseAssert.status(
    consulta,
    STATUS.consulta,
    "consulta após criação deve retornar o status HTTP confirmado",
  );

  return validarSchema({
    resposta,
    fixture: SCHEMAS.recurso,
    nome: "resposta da criação do recurso",
  })
    .then(() =>
      validarSchema({
        resposta: consulta,
        fixture: SCHEMAS.recurso,
        nome: "resposta da consulta após criação",
      }),
    )
    .then(() => {
      validarCamposPersistidos({
        corpo: resposta.body,
        esperado: enviado,
        id: resposta.body.id,
        origem: "resposta da criação",
      });
      validarCamposPersistidos({
        corpo: consulta.body,
        esperado: enviado,
        id: resposta.body.id,
        origem: "consulta após criação",
      });
    });
};

const atualizacaoPersistida = ({ resposta, consulta, enviado, id }) => {
  BaseAssert.status(
    resposta,
    STATUS.atualizacao,
    "atualização deve retornar o status HTTP confirmado",
  );
  BaseAssert.status(
    consulta,
    STATUS.consulta,
    "consulta após atualização deve retornar o status HTTP confirmado",
  );

  return validarSchema({
    resposta,
    fixture: SCHEMAS.recurso,
    nome: "resposta da atualização do recurso",
  })
    .then(() =>
      validarSchema({
        resposta: consulta,
        fixture: SCHEMAS.recurso,
        nome: "resposta da consulta após atualização",
      }),
    )
    .then(() => {
      validarCamposPersistidos({
        corpo: resposta.body,
        esperado: enviado,
        id,
        origem: "resposta da atualização",
      });
      validarCamposPersistidos({
        corpo: consulta.body,
        esperado: enviado,
        id,
        origem: "consulta após atualização",
      });
    });
};

const preservouOriginal = ({ consulta, original, id }) => {
  BaseAssert.status(
    consulta,
    STATUS.consulta,
    "consulta após rejeição deve retornar o status HTTP confirmado",
  );

  return validarSchema({
    resposta: consulta,
    fixture: SCHEMAS.recurso,
    nome: "resposta da consulta após rejeição",
  }).then(() => {
    validarCamposPersistidos({
      corpo: consulta.body,
      esperado: original,
      id,
      origem: "consulta após rejeição",
    });
  });
};

const exclusaoConfirmada = ({ resposta, consulta }) => {
  BaseAssert.semConteudo(resposta, STATUS.exclusao);
  return validarErro({
    resposta: consulta,
    erro: ERROS.naoEncontrado,
    nome: "consulta após exclusão",
  });
};

const nomeObrigatorio = (resposta) =>
  validarSchema({
    resposta,
    fixture: SCHEMAS.erro,
    nome: "erro de validação do nome",
  }).then(() => {
    BaseAssert.erroDeCampo(resposta, ERROS.nomeObrigatorio);
    // Reforço anti-persistência: uma criação rejeitada não pode devolver id de recurso criado.
    // (Provar ausência total de persistência exigiria um campo único pesquisável, que este
    // recurso ilustrativo não tem; aqui garantimos ao menos que nenhum id vazou na resposta.)
    expect(resposta.body?.id, "criação rejeitada não deve retornar id de recurso criado").to.not
      .exist;
  });

const corpoInvalido = (resposta, nome) =>
  validarErro({
    resposta,
    erro: ERROS.corpoInvalido,
    nome,
  });

const semAutenticacao = (resposta, nome) =>
  validarErro({
    resposta,
    erro: ERROS.semAutenticacao,
    nome,
  });

const semPermissao = (resposta, nome) =>
  validarErro({
    resposta,
    erro: ERROS.semPermissao,
    nome,
  });

const listaContemRecurso = ({ resposta, id, enviado, ausenteId }) => {
  BaseAssert.status(resposta, STATUS.consulta, "listagem deve retornar o status HTTP confirmado");
  return validarSchema({
    resposta,
    fixture: SCHEMAS.lista,
    nome: "resposta da listagem do recurso",
  }).then(() => {
    const encontrado = resposta.body.items.find((item) => item.id === id);
    expect(encontrado, "listagem filtrada deve conter o recurso criado").to.exist;
    expect(encontrado.nome, "item listado deve manter o nome enviado na criação").to.equal(
      enviado.nome,
    );
    expect(
      encontrado.descricao,
      "item listado deve manter a descrição enviada na criação",
    ).to.equal(enviado.descricao);
    // Prova que o filtro EXCLUI: um recurso de nome diferente não pode aparecer no resultado.
    // Sem isto, um backend que ignora o filtro e devolve tudo passaria no teste.
    if (ausenteId !== undefined) {
      const intruso = resposta.body.items.find((item) => item.id === ausenteId);
      expect(intruso, "filtro exato não pode retornar recurso de nome diferente").to.not.exist;
    }
  });
};

const consultaAutorizada = ({ resposta, id }) => {
  BaseAssert.status(resposta, STATUS.consulta, "perfil com leitura deve consultar o recurso");
  return validarSchema({
    resposta,
    fixture: SCHEMAS.recurso,
    nome: "resposta da consulta com permissão de leitura",
  }).then(() => {
    expect(resposta.body.id, "consulta autorizada deve retornar o recurso solicitado").to.equal(id);
  });
};

const uploadAceito = ({ resposta, arquivo }) => {
  BaseAssert.status(resposta, STATUS.upload, "upload deve retornar o status HTTP confirmado");
  return validarSchema({
    resposta,
    fixture: SCHEMAS.arquivo,
    nome: "resposta do upload do arquivo",
  }).then(() => {
    expect(resposta.body.id, "upload deve retornar o ID do arquivo").to.be.a("string").and.not.be
      .empty;
    expect(resposta.body.nome, "upload deve retornar o mesmo nome enviado").to.equal(arquivo.nome);
    expect(resposta.body.mediaType, "upload deve retornar o mesmo tipo de mídia enviado").to.equal(
      arquivo.mediaType,
    );
  });
};

const downloadIntegro = ({ resposta, arquivo }) => {
  BaseAssert.status(resposta, STATUS.download, "download deve retornar o status HTTP confirmado");
  expect(
    resposta.headers["content-type"],
    "download deve retornar o tipo de mídia confirmado",
  ).to.equal(arquivo.mediaType);
  expect(
    resposta.headers["content-disposition"],
    "download deve identificar o nome do arquivo como anexo",
  ).to.equal(`attachment; filename="${arquivo.nome}"`);

  const recebidos = Cypress.Buffer.from(resposta.body, "binary");
  expect([...recebidos], "download deve preservar exatamente os bytes enviados").to.deep.equal([
    ...arquivo.bytes,
  ]);
};

export const RecursoAssert = Object.freeze({
  criacaoPersistida,
  atualizacaoPersistida,
  preservouOriginal,
  exclusaoConfirmada,
  nomeObrigatorio,
  corpoInvalido,
  semAutenticacao,
  semPermissao,
  listaContemRecurso,
  consultaAutorizada,
  uploadAceito,
  downloadIntegro,
});
