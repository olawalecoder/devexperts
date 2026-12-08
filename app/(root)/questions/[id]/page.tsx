import Link from "next/link";
import { notFound } from "next/navigation";
import React from "react";

import { auth } from "@/auth";
import AllAnswers from "@/components/answers/AllAnswers";
import TagCard from "@/components/cards/TagCard";
import { Preview } from "@/components/editor/Preview";
import AnswerForm from "@/components/forms/AnswerForm";
import Metric from "@/components/Metric";
import UserAvatar from "@/components/UserAvatar";
import ROUTES from "@/constants/routes";
import { getAnswers } from "@/lib/actions/answer.action";
import { getQuestion } from "@/lib/actions/question.action";
import { formatNumber, getTimeStamp } from "@/lib/utils";
import { RouteParams } from "@/types/global";

import View from "../view";

const QuestionDetails = async ({ params }: RouteParams) => {
  const { id } = await params;
  const { success, data: question, status } = await getQuestion({ questionId: id });

  if (status === 404) notFound();
  if (!success || !question) {
    return (
      <section className="text-dark200_light900 space-y-4" role="alert">
        <h1 className="h2-bold">Question temporarily unavailable</h1>
        <p>We couldn&apos;t load this question. Please try again shortly.</p>
        <a className="primary-text-gradient" href={ROUTES.QUESTION(id)}>Try again</a>
        <Link className="block" href={ROUTES.HOME}>Browse questions</Link>
      </section>
    );
  }

  const session = await auth();

  const {
    success: areAnswersLoaded,
    data: answersResult,
    error: answersError,
  } = await getAnswers({
    questionId: id,
    page: 1,
    pageSize: 10,
    filter: "latest",
  });


  const { author, createdAt, answers, views, tags, content, title } = question;

  return (
    <>
      {session?.user?.id && <View questionId={id} />}

      <div className="flex-start w-full flex-col">
        <div className="flex w-full flex-col-reverse justify-between">
          <div className="flex items-center justify-start gap-1">
            <UserAvatar
              id={author?._id ?? ""}
              name={author?.name ?? "Former member"}
              className="size-[22px]"
              fallbackClassName="text-[10px]"
            />
            <Link href={author?._id ? ROUTES.PROFILE(author._id) : ROUTES.COMMUNITY}>
              <p className="paragraph-semibold text-dark300_light700">
                {author?.name ?? "Former member"}
              </p>
            </Link>
          </div>

          <div className="flex justify-end">
            <p>Votes</p>
          </div>
        </div>

        <h2 className="h2-semibold text-dark200_light900 mt-3.5 w-full">
          {title}
        </h2>
      </div>

      <div className="mb-8 mt-5 flex flex-wrap gap-4">
        <Metric
          imgUrl="/icons/clock.svg"
          alt="clock icon"
          value={` asked ${getTimeStamp(new Date(createdAt))}`}
          title=""
          textStyles="small-regular text-dark400_light700"
        />
        <Metric
          imgUrl="/icons/message.svg"
          alt="message icon"
          value={answers}
          title=""
          textStyles="small-regular text-dark400_light700"
        />
        <Metric
          imgUrl="/icons/eye.svg"
          alt="eye icon"
          value={formatNumber(views)}
          title=""
          textStyles="small-regular text-dark400_light700"
        />
      </div>

      <Preview content={content} />

      <div className="mt-8 flex flex-wrap gap-2">
        {tags.map((tag: Tag) => (
          <TagCard
            key={tag._id}
            _id={tag._id as string}
            name={tag.name}
            compact
          />
        ))}
      </div>

      <section className="my-5">
        <AllAnswers
          data={answersResult?.answers}
          success={areAnswersLoaded}
          error={answersError}
          totalAnswers={answersResult?.totalAnswers || 0}
        />
      </section>

      <section className="my-5">
        {session?.user?.id ? (
          <AnswerForm
            questionId={question._id}
            questionTitle={question.title}
            questionContent={question.content}
          />
        ) : (
          <div className="text-dark200_light900 space-y-3 rounded-lg border p-6">
            <h3 className="h3-semibold">Have an answer to share?</h3>
            <p>Sign in to post an answer or use AI assistance.</p>
            <Link
              className="primary-text-gradient"
              href={`${ROUTES.SIGN_IN}?callbackUrl=${encodeURIComponent(ROUTES.QUESTION(id))}`}
            >
              Sign in to answer
            </Link>
          </div>
        )}
      </section>
      
    </>
  );
};

export default QuestionDetails;