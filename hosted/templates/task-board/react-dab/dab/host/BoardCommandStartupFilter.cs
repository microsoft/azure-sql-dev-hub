using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;

namespace TeamBoard;

public sealed class BoardCommandStartupFilter : IStartupFilter
{
    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        app.Use(async (context, nextMiddleware) =>
        {
            var request = context.Request;
            if (!HttpMethods.IsGet(request.Method) && !HttpMethods.IsHead(request.Method)
                && !HttpMethods.IsOptions(request.Method))
            {
                string origin = request.Headers.Origin.ToString();
                var expected = Environment.GetEnvironmentVariable("BOARD_ORIGIN");
                if (!HttpMethods.IsPost(request.Method)
                    || request.Headers["X-Board-Command"] != "1"
                    || !request.HasJsonContentType()
                    || (origin.Length != 0 && (string.IsNullOrEmpty(expected)
                        || !string.Equals(expected, origin, StringComparison.Ordinal)))
                    || (request.Headers.ContainsKey("Sec-Fetch-Site")
                        && request.Headers["Sec-Fetch-Site"] != "same-origin"))
                {
                    context.Response.StatusCode = StatusCodes.Status403Forbidden;
                    await context.Response.WriteAsJsonAsync(new
                    {
                        error = new { code = "CommandRejected", message = "Use the signed-in board to save changes." }
                    });
                    return;
                }
            }
            context.Response.Headers.CacheControl = "no-store";
            await nextMiddleware(context);
        });
        next(app);
    };
}
